/*
 * Face or fingerprint sign-in (passkeys), against the test database: setting one up, signing in
 * with it, what is asked before an account's passkeys are changed, how it stands with the MLS's
 * rule about a second step, and what staff do to it.
 *
 * A device is stood in for by tests/passkey-device.ts, which answers as a real one does. The
 * functions a member's own pages call read the request's cookies, so a request is stood in for
 * here: `request.cookie` is what the browser would send.
 */
import { createHmac } from "node:crypto";
import { desc, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const request = { cookie: "" };
vi.mock("next/headers", () => ({ headers: async () => new Headers(request.cookie ? { cookie: request.cookie } : {}) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import { db, pool } from "../src/db";
import { accountEvent, accountSecurity, member, passkey, session, signInAttempt, type Member } from "../src/db/schema";
import { createMember, listMembers, lockDownAccount, removePasskeysByStaff, resetSecondStep, setMemberStatus, setPasswordWithLink } from "../src/lib/members";
import { finishPasskeySetUp, passkeySignInOptions, passkeysOf, removeOwnPasskey, signInWithPasskey, startPasskeySetUp } from "../src/lib/passkeys";
import { completeSecondStep, confirmSecondStep, signInWithSetUpLink, startSecondStep } from "../src/lib/second-step";
import { getCurrentMember, getMemberSettingUp } from "../src/lib/session";
import { signInWithPassword } from "../src/lib/sign-in";
import { latestSignInSettings, saveSignInSettings } from "../src/lib/sign-in-settings";
import { SIGN_IN_FAILURES_ALLOWED } from "../src/lib/rules/local";
import { Device } from "./passkey-device";

const run = Date.now();
const smtp = process.env.SMTP_URL;
const PASSWORD = "a password beside a passkey";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL!).origin;
let staff: Member;
let officeKey: string;
let serial = 0;

function codeFor(key: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of key.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const fresh = async (m: Member) => (await db.select().from(member).where(eq(member.MemberKey, m.MemberKey)))[0]!;
const sessions = async (m: Member) => (await db.select().from(session).where(eq(session.userId, m.OsmlsUserId))).length;
const tries = async (m: Member) => (await db.select().from(signInAttempt).where(eq(signInAttempt.Email, m.MemberEmail))).length;
const held = async (m: Member) => (await passkeysOf(m.OsmlsUserId)).length;
const lastEvent = async (m: Member) => (await db.select().from(accountEvent).where(eq(accountEvent.UserId, m.OsmlsUserId)).orderBy(desc(accountEvent.EventKey)).limit(1))[0]?.Kind;
const said = (work: Promise<unknown>) => work.then(() => "allowed", (error) => String((error as Error).message));
const needed = (work: Promise<unknown>) => work.then(() => "nothing", (error) => (error as { needs?: string }).needs ?? `refused: ${(error as Error).message}`);
/** The browser keeps what it is given, each cookie under its name. */
const take = (cookies: string) => {
  const jar = new Map((request.cookie ? request.cookie.split("; ") : []).concat(cookies ? cookies.split("; ") : []).map((c) => [c.slice(0, c.indexOf("=")), c] as const));
  request.cookie = [...jar.values()].join("; ");
};
/** The member's sessions are made to look as if they began a while ago: the moment straight after signing in has passed. */
const later = (m: Member) => db.update(session).set({ createdAt: new Date(Date.now() - 10 * 60 * 1000) }).where(eq(session.userId, m.OsmlsUserId));
const signOut = () => void (request.cookie = "");
const rule = async (who: "nobody" | "staff" | "everyone") => {
  const now = await latestSignInSettings();
  if (now.secondStepRequiredFor !== who) await saveSignInSettings(staff, who, now.trustedDevicesAllowed ? "yes" : "no", now.version, "for the test");
};

async function add(role: "agent" | "staff" = "agent") {
  const n = ++serial;
  const made = await createMember(staff, { firstName: "Pass", lastName: `Key${n}`, email: `passkey-${run}-${n}@osmls.example`, memberId: `K${run}-${n}`, role, officeKey: role === "agent" ? officeKey : "", phone: "" });
  await setPasswordWithLink(made.passwordLink.link!.split("/").pop()!, PASSWORD);
  return fresh(made.member);
}
/** Signs in with the password, as a browser would, and takes up the session. */
async function withPassword(m: Member) {
  signOut();
  const result = await signInWithPassword(m.MemberEmail, PASSWORD, { given: take });
  return result;
}
async function setUpOn(device: Device, proof?: { password?: string; code?: string }) {
  const asked = await startPasskeySetUp(proof, { given: take });
  await finishPasskeySetUp(device.make(asked as never));
}
async function signInOn(device: Device) {
  signOut();
  const asked = await passkeySignInOptions({ given: take });
  return signInWithPasskey(device.answer(asked as never), { given: take });
}
/** A member with a passkey on a device of theirs, set up straight after signing in. Leaves them signed out. */
async function withPasskey(role: "agent" | "staff" = "agent") {
  const m = await add(role);
  await withPassword(m);
  const device = new Device(ORIGIN);
  await setUpOn(device);
  signOut();
  return { m, device };
}

beforeAll(async () => {
  delete process.env.SMTP_URL;
  [staff] = await db.select().from(member).where(eq(member.MemberMlsId, "ST0001"));
  [{ OfficeKey: officeKey }] = (await db.select().from(member).where(eq(member.MemberMlsId, "AG1001"))) as { OfficeKey: string }[];
});
beforeEach(signOut);
afterAll(async () => {
  process.env.SMTP_URL = smtp;
  await rule("nobody");
  await db.update(member).set({ MemberStatus: "Inactive" }).where(like(member.MemberMlsId, `K${run}-%`));
  await db.delete(signInAttempt).where(like(signInAttempt.Email, `%${run}%`));
  await pool.end();
});

describe("setting it up and signing in", () => {
  it("is set up straight after signing in with nothing more asked, and then signs the member in by itself", async () => {
    const m = await add();
    expect(await withPassword(m)).toEqual({ ok: true, mustChangePassword: false });
    const device = new Device(ORIGIN);
    await setUpOn(device);
    expect(await held(m)).toBe(1);
    expect(await lastEvent(m)).toBe("Face or fingerprint sign-in set up");
    expect((await passkeysOf(m.OsmlsUserId))[0]!.synced).toBe(true);

    expect(await signInOn(device)).toEqual({ ok: true, mustChangePassword: false });
    expect((await getCurrentMember())?.MemberKey).toBe(m.MemberKey);
    expect(await lastEvent(m)).toBe("Signed in with face or fingerprint");
    // The password goes on working beside it.
    expect(await withPassword(m)).toEqual({ ok: true, mustChangePassword: false });
  });

  it("refuses a device that did not check the person, at set-up and at sign-in", async () => {
    const m = await add();
    await withPassword(m);
    const careless = new Device(ORIGIN);
    careless.checksThePerson = false;
    expect(await said(setUpOn(careless))).toBe("That did not work. Try again.");
    expect(await held(m)).toBe(0);

    const device = new Device(ORIGIN);
    await setUpOn(device);
    device.checksThePerson = false;
    expect(await signInOn(device)).toEqual({ ok: false, reason: "no-match" });
    expect(await getCurrentMember()).toBeNull();
    expect(await lastEvent(m)).toBe("Sign-in refused: face or fingerprint not accepted");
    device.checksThePerson = true;
    expect((await signInOn(device)).ok).toBe(true);
  });

  it("refuses an answer made for another address, and a passkey that is not this installation's", async () => {
    const { m, device } = await withPasskey();
    const elsewhere = new Device("https://osmls.example.invalid");
    // The same key, answering for another site: what a copy of the sign-in page would get.
    Object.assign(elsewhere, { key: (device as unknown as { key: unknown }).key, id: device.id });
    expect(await signInOn(elsewhere)).toEqual({ ok: false, reason: "no-match" });
    expect(await lastEvent(m)).toBe("Sign-in refused: face or fingerprint not accepted");
    const stranger = new Device(ORIGIN);
    expect(await signInOn(stranger)).toEqual({ ok: false, reason: "no-match" });
    expect(await getCurrentMember()).toBeNull();
  });

  it("does not sign one member in with another's passkey where an address was typed first", async () => {
    // Two members with passkeys on one shared device. One types their address and password; the device answers with the other's.
    const mine = await withPasskey();
    const theirs = await withPasskey();
    signOut();
    const before = [await sessions(mine.m), await sessions(theirs.m)];
    const asked = await passkeySignInOptions({ given: take });
    expect(await signInWithPasskey(theirs.device.answer(asked as never), { given: take, expected: mine.m.MemberEmail })).toEqual({ ok: false, reason: "no-match" });
    expect(await getCurrentMember()).toBeNull();
    // No session was begun for either of them.
    expect([await sessions(mine.m), await sessions(theirs.m)]).toEqual(before);
    // Nothing is wrong with the other account: nothing is recorded against it, and nothing counted.
    expect(await lastEvent(theirs.m)).toBe("Face or fingerprint sign-in set up");
    expect(await tries(theirs.m)).toBe(0);
    // Their own passkey is accepted, however the address was typed.
    signOut();
    const again = await passkeySignInOptions({ given: take });
    expect(await signInWithPasskey(mine.device.answer(again as never), { given: take, expected: `  ${mine.m.MemberEmail.toUpperCase()} ` })).toEqual({ ok: true, mustChangePassword: false });
    expect((await getCurrentMember())?.MemberKey).toBe(mine.m.MemberKey);
  });

  it("counts refusals with tries at the password, and stops checking after too many", async () => {
    const { m, device } = await withPasskey();
    device.checksThePerson = false;
    for (let i = 0; i < SIGN_IN_FAILURES_ALLOWED; i++) expect(await signInOn(device)).toEqual({ ok: false, reason: "no-match" });
    device.checksThePerson = true;
    expect(await signInOn(device)).toMatchObject({ ok: false, reason: "too-many" });
    expect(await lastEvent(m)).toBe("Sign-in refused: too many tries");
    await db.delete(signInAttempt).where(eq(signInAttempt.Email, m.MemberEmail));
    expect((await signInOn(device)).ok).toBe(true);
    expect(await tries(m)).toBe(0);
  });

  it("tells a suspended member so, and opens nothing", async () => {
    const { m, device } = await withPasskey();
    await setMemberStatus(staff, m.MemberKey, "Inactive", "for the test");
    expect(await signInOn(device)).toEqual({ ok: false, reason: "no-access" });
    expect(await getCurrentMember()).toBeNull();
    expect(await lastEvent(m)).toBe("Sign-in refused: access suspended");
  });
});

describe("changing an account's passkeys", () => {
  it("asks for the password again once the moment after signing in has passed, to add one and to remove one", async () => {
    const m = await add();
    await withPassword(m);
    await later(m);
    const device = new Device(ORIGIN);
    expect(await needed(setUpOn(device))).toBe("password");
    expect(await needed(setUpOn(device, { password: "not my password at all" }))).toBe("password");
    expect(await tries(m)).toBe(1);
    await setUpOn(device, { password: PASSWORD });
    expect(await tries(m)).toBe(0);
    const [mine] = await passkeysOf(m.OsmlsUserId);
    expect(await needed(removeOwnPasskey(mine!.id))).toBe("password");
    expect(await held(m)).toBe(1);
    await removeOwnPasskey(mine!.id, { password: PASSWORD });
    expect(await held(m)).toBe(0);
    expect(await lastEvent(m)).toBe("Face or fingerprint sign-in removed");
    expect((await signInOn(device)).ok).toBe(false);
  });

  it("asks for a code as well where the account has an authenticator", async () => {
    const m = await add();
    await withPassword(m);
    const setUp = await startSecondStep(PASSWORD);
    await confirmSecondStep(codeFor(setUp.key));
    // Turning it on begins a new session: they sign in again, with a code this time.
    signOut();
    const first = await signInWithPassword(m.MemberEmail, PASSWORD);
    if (first.ok || first.reason !== "second-step") throw new Error("expected to be asked for a code");
    const second = await completeSecondStep(codeFor(setUp.key), "code", { marker: first.marker });
    if (!second.ok) throw new Error("the code was refused");
    request.cookie = second.cookies;
    await later(m);
    const device = new Device(ORIGIN);
    expect(await needed(setUpOn(device, { password: PASSWORD }))).toBe("password-and-code");
    expect(await needed(setUpOn(device, { password: PASSWORD, code: "000000" }))).toBe("password-and-code");
    await setUpOn(device, { password: PASSWORD, code: setUp.recoveryCodes[0]! });
    expect(await held(m)).toBe(1);
    // With a passkey the member signs in without being asked for a code.
    expect(await signInOn(device)).toEqual({ ok: true, mustChangePassword: false });
    expect((await getCurrentMember())?.MemberKey).toBe(m.MemberKey);
  });

  it("removes nobody else's", async () => {
    const { m } = await withPasskey();
    const [theirs] = await passkeysOf(m.OsmlsUserId);
    const other = await add();
    await withPassword(other);
    expect(await said(removeOwnPasskey(theirs!.id))).toBe("Not found.");
    expect(await held(m)).toBe(1);
  });
});

describe("where the MLS asks a second step", () => {
  afterAll(() => rule("nobody"));

  it("counts a passkey as one: its holder owes no authenticator, and their password alone opens nothing", async () => {
    const { m, device } = await withPasskey();
    await rule("everyone");
    expect(await signInOn(device)).toEqual({ ok: true, mustChangePassword: false });
    expect((await getCurrentMember())?.MemberKey).toBe(m.MemberKey);
    expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(false);

    const before = await sessions(m);
    expect(await withPassword(m)).toEqual({ ok: false, reason: "use-passkey" });
    expect(await sessions(m)).toBe(before);
    expect(await getCurrentMember()).toBeNull();
    expect(await lastEvent(m)).toBe("Sign-in refused: password alone is not enough");
    await rule("nobody");
  });

  it("lets a member who has none set up a passkey in place of an authenticator", async () => {
    const m = await add();
    await rule("everyone");
    expect((await withPassword(m)).ok).toBe(true);
    // Signed in, and nobody until they have a second step.
    expect(await getCurrentMember()).toBeNull();
    expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(true);
    await setUpOn(new Device(ORIGIN));
    expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(false);
    await rule("nobody");
  });

  it("asks such a member for their passkey, not their password, before their passkeys are changed", async () => {
    const { m, device } = await withPasskey();
    await rule("everyone");
    await signInOn(device);
    await later(m);
    const second = new Device(ORIGIN);
    expect(await needed(setUpOn(second, { password: PASSWORD }))).toBe("passkey");
    const [mine] = await passkeysOf(m.OsmlsUserId);
    expect(await needed(removeOwnPasskey(mine!.id, { password: PASSWORD }))).toBe("passkey");
    // Signing in again with the passkey is the proof.
    await signInOn(device);
    await setUpOn(second);
    expect(await held(m)).toBe(2);
    await rule("nobody");
  });

  it("has staff reset it, which removes the passkeys and lets them back in only with the link and their password", async () => {
    const { m, device } = await withPasskey();
    await rule("everyone");
    const sent = await resetSecondStep(staff, m.MemberKey, "lost their phone", "yes");
    expect(await held(m)).toBe(0);
    expect(await signInOn(device)).toEqual({ ok: false, reason: "no-match" });
    expect((await withPassword(m)).ok).toBe(false);
    signOut();
    const { marker } = await signInWithSetUpLink(sent.link!.split("/").pop()!, PASSWORD);
    request.cookie = marker;
    expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(true);
    const replacement = new Device(ORIGIN);
    await setUpOn(replacement);
    expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(false);
    const [security] = await db.select().from(accountSecurity).where(eq(accountSecurity.UserId, m.OsmlsUserId));
    expect(security!.SecondStepSetupPending).toBe(false);
    expect((await signInOn(replacement)).ok).toBe(true);
    await rule("nobody");
  });

  it("does not let staff simply remove it, which would leave the password alone to let them back in", async () => {
    const { m } = await withPasskey();
    await rule("everyone");
    expect(await said(removePasskeysByStaff(staff, m.MemberKey, "asked to"))).toBe("It is their second step, which this MLS requires of them. Reset their second step instead.");
    expect(await held(m)).toBe(1);
    await rule("nobody");
  });
});

describe("what staff do", () => {
  it("removes every passkey when an account is locked down", async () => {
    const { m, device } = await withPasskey();
    await lockDownAccount(staff, m.MemberKey, "in the wrong hands");
    expect(await held(m)).toBe(0);
    expect(await signInOn(device)).toEqual({ ok: false, reason: "no-match" });
    expect(await getCurrentMember()).toBeNull();
  });

  it("refuses a passkey on a locked-down account even if one is somehow there", async () => {
    const { m, device } = await withPasskey();
    const rows = await db.select().from(passkey).where(eq(passkey.userId, m.OsmlsUserId));
    await lockDownAccount(staff, m.MemberKey, "in the wrong hands");
    await db.insert(passkey).values(rows);
    expect(await signInOn(device)).toEqual({ ok: false, reason: "no-match" });
    expect(await sessions(m)).toBe(0);
    expect(await lastEvent(m)).toBe("Sign-in refused: account locked down");
  });

  it("removes a member's passkeys with a reason, signs them out, and records it; never on their own account", async () => {
    const { m, device } = await withPasskey();
    await signInOn(device);
    signOut();
    // The Members list says who has it, to staff who may act on that account, and to nobody else.
    expect((await listMembers(staff, { q: m.MemberEmail }))![0]).toMatchObject({ secondStep: false, passkey: true });
    expect(await said(removePasskeysByStaff(staff, m.MemberKey, ""))).not.toBe("allowed");
    await removePasskeysByStaff(staff, m.MemberKey, "phone sold");
    expect(await held(m)).toBe(0);
    expect(await sessions(m)).toBe(0);
    expect(await lastEvent(m)).toBe("Face or fingerprint sign-in removed by staff");
    expect((await listMembers(staff, { q: m.MemberEmail }))![0]).toMatchObject({ secondStep: false, passkey: false });
    expect(await said(removePasskeysByStaff(staff, m.MemberKey, "again"))).toBe("They have no face or fingerprint sign-in to remove.");
    expect(await said(removePasskeysByStaff(staff, staff.MemberKey, "mine"))).toBe("You cannot do this to your own account here. Remove it on your account page.");
    const agent = await add();
    expect(await said(removePasskeysByStaff(agent, m.MemberKey, "not staff"))).toBe("Not found.");
    // Their password still signs them in, and they can set it up again.
    expect((await withPassword(m)).ok).toBe(true);
  });
});
