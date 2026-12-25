/*
 * The second step at sign-in, against the test database: turning it on, signing in with it,
 * recovery codes, replacing an authenticator, turning it off, a reset by staff with its
 * one-time link, the MLS's own rule about who must have one, and the limits on guessing.
 *
 * The functions a member's own pages call read the request's cookies, so a request is stood
 * in for here: `request.cookie` is what the browser would send.
 */
import { createHmac } from "node:crypto";
import { and, desc, eq, like } from "drizzle-orm";
import encodeQR from "qr";
import decodeQR from "qr/decode.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const request = { cookie: "" };
vi.mock("next/headers", () => ({ headers: async () => new Headers(request.cookie ? { cookie: request.cookie } : {}) }));
// Pages are sent elsewhere by throwing; here that is an error with the address in it.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import { db, pool } from "../src/db";
import { accountEvent, accountSecurity, member, session, signInAttempt, twoFactor, user, verification, type Member } from "../src/db/schema";
import { changeOwnPassword } from "../src/lib/account";
import { getAccountEvents, secondStepOf } from "../src/lib/account-events";
import { auth } from "../src/lib/auth";
import { consumerFor, createDataConsumer, revokeDataConsumer } from "../src/lib/data-exchange";
import { changeMemberEmail, createMember, listMembers, lockDownAccount, resetSecondStep, restoreAdministrator, sendPasswordLink, setCapabilities, setPasswordWithLink } from "../src/lib/members";
import { completeSecondStep, confirmSecondStep, forgetOwnTrustedDevices, signInWithSetUpLink, startSecondStep, turnOffSecondStep } from "../src/lib/second-step";
import { getCurrentMember, getMemberSettingUp } from "../src/lib/session";
import { cookiesSet, signInWithPassword } from "../src/lib/sign-in";
import { latestSignInSettings, saveSignInSettings } from "../src/lib/sign-in-settings";
import { SIGN_IN_FAILURES_ALLOWED, SIGN_IN_WINDOW_MINUTES } from "../src/lib/rules/local";

const run = Date.now();
const smtp = process.env.SMTP_URL;
const PASSWORD = "a password for two steps";
const MINUTE = 60 * 1000;
let staff: Member;
let officeKey: string;
let serial = 0;

/** A six-digit code for a setup key, as an authenticator app works it out. */
function codeFor(key: string, at = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of key.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
const wrongCodeFor = (key: string) => String((Number(codeFor(key)) + 1) % 1_000_000).padStart(6, "0");

/** What a reader makes of a code drawn for this text: drawn as dots, enlarged to a picture, and read back. */
function readQR(text: string): string {
  const dots = encodeQR(text, "raw");
  const scale = 4;
  const size = dots.length * scale;
  const data = new Uint8Array(size * size * 4).fill(255);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (dots[Math.floor(y / scale)]![Math.floor(x / scale)]) data.set([0, 0, 0, 255], (y * size + x) * 4);
  return decodeQR({ width: size, height: size, data });
}

const fresh = async (m: Member) => (await db.select().from(member).where(eq(member.MemberKey, m.MemberKey)))[0]!;
const tokenOf = (link: { link: string | null }) => link.link!.split("/").pop()!;
const sessions = async (m: Member) => (await db.select().from(session).where(eq(session.userId, m.OsmlsUserId))).length;
const tries = async (m: Member) => (await db.select().from(signInAttempt).where(eq(signInAttempt.Email, m.MemberEmail))).length;
const forget = (m: Member) => db.delete(signInAttempt).where(eq(signInAttempt.Email, m.MemberEmail));
const lastEvent = async (m: Member) => (await db.select().from(accountEvent).where(eq(accountEvent.UserId, m.OsmlsUserId)).orderBy(desc(accountEvent.EventKey)).limit(1))[0]?.Kind;
const said = (run: Promise<unknown>) => run.then(() => "allowed", (error) => String((error as Error).message));

/** A new member with a password, and no second step. */
async function add(role: "agent" | "staff" = "agent", capabilities?: string[]) {
  const n = ++serial;
  const made = await createMember(staff, { firstName: "Two", lastName: `Step${n}`, email: `two-step-${run}-${n}@osmls.example`, memberId: `S${run}-${n}`, role, officeKey: role === "agent" ? officeKey : "", phone: "" });
  if (capabilities) await setCapabilities(staff, made.member.MemberKey, capabilities, "for the test");
  await setPasswordWithLink(tokenOf(made.passwordLink), PASSWORD);
  return fresh(made.member);
}
/** Signs the member in as their browser would, password and then code where one is asked, and takes up the session. */
async function browserOf(m: Member, key?: string, password = PASSWORD) {
  const first = await auth.api.signInEmail({ body: { email: m.MemberEmail, password }, returnHeaders: true });
  if (!(first.response as { twoFactorRedirect?: boolean }).twoFactorRedirect) return (request.cookie = cookiesSet(first.headers));
  const second = await auth.api.verifyTOTP({ body: { code: codeFor(key!) }, headers: { cookie: cookiesSet(first.headers) }, returnHeaders: true });
  return (request.cookie = cookiesSet(second.headers));
}
/** A member with a second step on. Leaves them signed out. */
async function withSecondStep(role: "agent" | "staff" = "agent", capabilities?: string[]) {
  const m = await add(role, capabilities);
  await browserOf(m);
  const setUp = await startSecondStep(PASSWORD);
  await confirmSecondStep(codeFor(setUp.key));
  await db.delete(session).where(eq(session.userId, m.OsmlsUserId));
  await forget(m);
  request.cookie = "";
  return { m, key: setUp.key, codes: setUp.recoveryCodes };
}
/** The password step, expecting to be asked for the second. */
async function passwordStep(m: Member, password = PASSWORD, now?: Date) {
  const result = await signInWithPassword(m.MemberEmail, password, { now });
  if (result.ok || result.reason !== "second-step") throw new Error(`expected to be asked for the second step, got ${JSON.stringify(result)}`);
  return result.marker;
}

beforeAll(async () => {
  delete process.env.SMTP_URL;
  [staff] = await db.select().from(member).where(eq(member.MemberMlsId, "ST0001"));
  [{ OfficeKey: officeKey }] = (await db.select().from(member).where(eq(member.MemberMlsId, "AG1001"))) as { OfficeKey: string }[];
});
beforeEach(() => void (request.cookie = ""));
afterAll(async () => {
  process.env.SMTP_URL = smtp;
  // As installed, for whatever runs next.
  const now = await latestSignInSettings();
  if (now.secondStepRequiredFor !== "nobody" || !now.trustedDevicesAllowed) await saveSignInSettings(staff, "nobody", "yes", now.version, "after the tests");
  await db.update(member).set({ MemberStatus: "Inactive" }).where(like(member.MemberMlsId, `S${run}-%`));
  await db.delete(signInAttempt).where(like(signInAttempt.Email, `%${run}%`));
  await pool.end();
});

describe("turning the second step on", () => {
  it("takes the member's password, and is not on until a code from their app has proved it", async () => {
    const m = await add();
    await browserOf(m);
    expect(await said(startSecondStep("not my password at all"))).toBe("That is not your password.");
    expect(await tries(m)).toBe(1);
    const setUp = await startSecondStep(PASSWORD);
    expect(await tries(m)).toBe(0);
    expect([setUp.recoveryCodes.length, setUp.replacing, setUp.key.length > 15]).toEqual([10, false, true]);
    // The code to scan is the set-up address and nothing else: read back, it is the same, to the letter. (Read with
    // the reader that comes with the library that drew it. A phone's own reader is tried by hand.)
    expect(setUp.qr.startsWith("<svg")).toBe(true);
    expect(setUp.qr).toBe(encodeQR(setUp.uri, "svg"));
    expect(readQR(setUp.uri)).toBe(setUp.uri);
    expect(new URL(setUp.uri).protocol).toBe("otpauth:");
    expect(decodeURIComponent(new URL(setUp.uri).pathname)).toContain(m.MemberEmail);
    // Asked for, not proved: the password alone still signs in, and they are not yet held to anything.
    expect(await secondStepOf(m.OsmlsUserId)).toBe("off");
    expect(await signInWithPassword(m.MemberEmail, PASSWORD)).toEqual({ ok: true, mustChangePassword: false });
    expect(await said(confirmSecondStep(wrongCodeFor(setUp.key)))).toContain("That code is not right.");
    expect(await secondStepOf(m.OsmlsUserId)).toBe("off");
    await confirmSecondStep(` ${codeFor(setUp.key).slice(0, 3)} ${codeFor(setUp.key).slice(3)} `);
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
    expect(await lastEvent(m)).toBe("Second step turned on");
    expect(await tries(m)).toBe(0);
  });
});

describe("signing in with a second step", () => {
  it("gives no session for the right password alone, and one for the password and a code", async () => {
    const { m, key } = await withSecondStep();
    const marker = await passwordStep(m);
    expect(await sessions(m)).toBe(0);
    expect(marker).not.toMatch(/session_token/);
    request.cookie = marker;
    expect(await getCurrentMember()).toBeNull();
    request.cookie = "";
    expect(await completeSecondStep(wrongCodeFor(key), "code", { marker })).toEqual({ ok: false, reason: "wrong-code" });
    expect([await sessions(m), await lastEvent(m)]).toEqual([0, "Sign-in refused: wrong code"]);
    expect(await completeSecondStep(codeFor(key), "code", { marker })).toMatchObject({ ok: true, mustChangePassword: false });
    expect([await sessions(m), await lastEvent(m), await tries(m)]).toEqual([1, "Signed in", 0]);
    // A code with no password before it finishes nothing.
    expect(await completeSecondStep(codeFor(key), "code", {})).toEqual({ ok: false, reason: "start-over" });
  });

  it("counts wrong codes with wrong passwords, and a right password does not wipe out the wrong guesses before it", async () => {
    const { m, key } = await withSecondStep();
    const allowed = SIGN_IN_FAILURES_ALLOWED;
    for (let i = 0; i < allowed - 2; i++) expect((await signInWithPassword(m.MemberEmail, `wrong guess number ${i}`)).ok).toBe(false);
    // The right password: one more try, and the count stands.
    const marker = await passwordStep(m);
    expect(await tries(m)).toBe(allowed - 1);
    expect(await completeSecondStep(wrongCodeFor(key), "code", { marker })).toEqual({ ok: false, reason: "wrong-code" });
    // That was the last allowed. Now even the right code is refused, and so is the right password.
    const refused = await completeSecondStep(codeFor(key), "code", { marker });
    expect(refused).toMatchObject({ ok: false, reason: "too-many" });
    expect(await signInWithPassword(m.MemberEmail, PASSWORD)).toMatchObject({ ok: false, reason: "too-many" });
    expect(await sessions(m)).toBe(0);
    expect(await lastEvent(m)).toBe("Sign-in refused: too many tries");
  });

  it("ends a half-done sign-in after five wrong codes, and locks the second step for a while after ten in a row", async () => {
    const { m, key } = await withSecondStep();
    // Each try is given its own quarter of an hour, so that OSMLS's own limit, proved above, stands aside
    // and the sign-in library's two limits can be seen.
    let at = Date.now();
    const later = () => new Date((at += (SIGN_IN_WINDOW_MINUTES + 1) * MINUTE));
    let marker = await passwordStep(m, PASSWORD, later());
    for (let i = 0; i < 5; i++) expect(await completeSecondStep(wrongCodeFor(key), "code", { marker, now: later() })).toEqual({ ok: false, reason: "wrong-code" });
    // That sign-in is spent: even the right code does not finish it, and the password is asked for again.
    expect(await completeSecondStep(codeFor(key), "code", { marker, now: later() })).toEqual({ ok: false, reason: "start-over" });
    expect(await sessions(m)).toBe(0);
    marker = await passwordStep(m, PASSWORD, later());
    for (let i = 0; i < 5; i++) expect((await completeSecondStep(wrongCodeFor(key), "code", { marker, now: later() })).ok).toBe(false);
    // Ten wrong in a row: the second step is locked, and the right code is refused while it is.
    const [locked] = await db.select().from(twoFactor).where(eq(twoFactor.userId, m.OsmlsUserId));
    expect(locked!.failedVerificationCount).toBe(10);
    expect(locked!.lockedUntil!.getTime() - Date.now()).toBeGreaterThan(14 * MINUTE);
    expect(locked!.lockedUntil!.getTime() - Date.now()).toBeLessThanOrEqual(15 * MINUTE);
    marker = await passwordStep(m, PASSWORD, later());
    expect(await completeSecondStep(codeFor(key), "code", { marker, now: later() })).toEqual({ ok: false, reason: "locked-for-a-while" });
    expect([await sessions(m), await lastEvent(m)]).toEqual([0, "Sign-in refused: second step locked for a while"]);
    // When the lock has run out, the right code signs in and the count of wrong ones starts again.
    await db.update(twoFactor).set({ lockedUntil: new Date(Date.now() - MINUTE) }).where(eq(twoFactor.userId, m.OsmlsUserId));
    expect((await completeSecondStep(codeFor(key), "code", { marker, now: later() })).ok).toBe(true);
    expect((await db.select().from(twoFactor).where(eq(twoFactor.userId, m.OsmlsUserId)))[0]!.failedVerificationCount).toBe(0);
  });

  it("takes a recovery code in place of the app's, once, and never without the password", async () => {
    const { m, codes } = await withSecondStep();
    expect(await completeSecondStep(codes[0], "recovery", {})).toEqual({ ok: false, reason: "start-over" });
    expect(await sessions(m)).toBe(0);
    let marker = await passwordStep(m);
    expect(await completeSecondStep(codes[0], "recovery", { marker })).toMatchObject({ ok: true, mustChangePassword: false });
    expect([await sessions(m), await lastEvent(m)]).toEqual([1, "Signed in with a recovery code"]);
    marker = await passwordStep(m);
    expect(await completeSecondStep(codes[0], "recovery", { marker })).toEqual({ ok: false, reason: "wrong-code" });
    expect(await completeSecondStep(codes[1], "recovery", { marker })).toMatchObject({ ok: true, mustChangePassword: false });
  });

  it("still asks for it after a password is set by link, and the link signs nobody in", async () => {
    const { m, key } = await withSecondStep();
    await setPasswordWithLink(tokenOf(await sendPasswordLink(staff, m.MemberKey)), "a new password by link");
    expect(await sessions(m)).toBe(0);
    const marker = await passwordStep(m, "a new password by link");
    expect(await sessions(m)).toBe(0);
    expect((await completeSecondStep(codeFor(key), "code", { marker })).ok).toBe(true);
  });

  it("is left in place by a lock-down, and asked for after the member is let back in", async () => {
    const { m, key } = await withSecondStep();
    await lockDownAccount(staff, m.MemberKey, "test");
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
    await setPasswordWithLink(tokenOf(await sendPasswordLink(staff, m.MemberKey)), "chosen after the lock-down");
    const marker = await passwordStep(m, "chosen after the lock-down");
    expect((await completeSecondStep(codeFor(key), "code", { marker })).ok).toBe(true);
  });
});

describe("replacing an authenticator", () => {
  it("cancels the old one and its recovery codes at once, and the password alone opens nothing at any moment", async () => {
    const { m, key: oldKey, codes: oldCodes } = await withSecondStep();
    await browserOf(m, oldKey);
    // An open session and the password are not enough to change how the account is protected.
    const needs = "To replace your authenticator, give a current code from it, or one of your recovery codes.";
    expect(await said(startSecondStep(PASSWORD))).toContain(needs);
    expect(await said(startSecondStep(PASSWORD, ""))).toContain(needs);
    expect(await said(startSecondStep(PASSWORD, wrongCodeFor(oldKey)))).toContain("That code is not right.");
    expect(await said(startSecondStep(PASSWORD, "not-a-recovery-code"))).toContain("That code is not right.");
    expect(await said(startSecondStep("not my password at all", codeFor(oldKey)))).toBe("That is not your password.");
    // Nothing was cancelled by any of that.
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
    await forget(m);
    const setUp = await startSecondStep(PASSWORD, codeFor(oldKey));
    expect(setUp.replacing).toBe(true);
    expect(setUp.key).not.toBe(oldKey);
    expect(setUp.recoveryCodes.some((code) => oldCodes.includes(code))).toBe(false);

    // Begun and not yet proved. Elsewhere, the password alone still gets no session, and nothing finishes the sign-in:
    // not the old authenticator, not an old recovery code, not even the new authenticator until it is proved here.
    const before = await sessions(m);
    const marker = await passwordStep(m);
    for (const [code, kind] of [[codeFor(oldKey), "code"], [oldCodes[0], "recovery"], [codeFor(setUp.key), "code"]] as const)
      expect((await completeSecondStep(code, kind, { marker, now: new Date(Date.now() + 20 * MINUTE) })).ok).toBe(false);
    expect(await sessions(m)).toBe(before);
    expect(await secondStepOf(m.OsmlsUserId)).toBe("waiting");
    // The session they began in is held to finishing it.
    expect(await getCurrentMember()).toBeNull();
    expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(true);

    await forget(m);
    await confirmSecondStep(codeFor(setUp.key));
    expect(await lastEvent(m)).toBe("Authenticator replaced");
    expect((await getCurrentMember())?.MemberKey).toBe(m.MemberKey);
    // The new one signs in; the old one and the old codes never do again.
    request.cookie = "";
    let again = await passwordStep(m);
    expect((await completeSecondStep(codeFor(oldKey), "code", { marker: again })).ok).toBe(false);
    expect((await completeSecondStep(oldCodes[1], "recovery", { marker: again })).ok).toBe(false);
    expect((await completeSecondStep(codeFor(setUp.key), "code", { marker: again })).ok).toBe(true);
    again = await passwordStep(m);
    expect((await completeSecondStep(setUp.recoveryCodes[0], "recovery", { marker: again })).ok).toBe(true);
  });
});

describe("replacing an authenticator after losing the phone", () => {
  it("takes the password and a recovery code, which is spent by it", async () => {
    const { m, codes } = await withSecondStep();
    // Signed in with one recovery code; a second proves who they are for the replacement.
    const marker = await passwordStep(m);
    const done = await auth.api.verifyBackupCode({ body: { code: codes[0]! }, headers: { cookie: marker }, returnHeaders: true });
    request.cookie = cookiesSet(done.headers);
    await forget(m);
    expect(await said(startSecondStep(PASSWORD, codes[0]))).toContain("That code is not right.");
    await forget(m);
    const setUp = await startSecondStep(PASSWORD, codes[1]);
    expect(setUp.replacing).toBe(true);
    await confirmSecondStep(codeFor(setUp.key));
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
  });
});

describe("turning the second step off", () => {
  it("takes the password and a current code, and then the password alone signs in", async () => {
    const { m, key } = await withSecondStep();
    await browserOf(m, key);
    expect(await said(turnOffSecondStep("not my password at all", codeFor(key)))).toBe("That is not your password.");
    expect(await said(turnOffSecondStep(PASSWORD, wrongCodeFor(key)))).toBe("That code is not right.");
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
    await turnOffSecondStep(PASSWORD, codeFor(key));
    expect([await secondStepOf(m.OsmlsUserId), await lastEvent(m)]).toEqual(["off", "Second step turned off"]);
    request.cookie = "";
    expect(await signInWithPassword(m.MemberEmail, PASSWORD)).toEqual({ ok: true, mustChangePassword: false });
  });
});

describe("a second step reset by staff", () => {
  it("needs a reason, a confirmation, authority over that account, and something to reset", async () => {
    const { m } = await withSecondStep();
    const plain = await add();
    const managesMembers = await add("staff", ["members"]);
    const { m: otherStaff } = await withSecondStep("staff", ["staff"]);
    expect(await said(resetSecondStep(staff, m.MemberKey, "", "yes"))).toBe("Give a reason.");
    expect(await said(resetSecondStep(staff, m.MemberKey, "lost phone", undefined))).toBe("Confirm that you have checked who you are dealing with.");
    expect(await said(resetSecondStep(staff, plain.MemberKey, "lost phone", "yes"))).toBe("They have no second step to reset.");
    // Someone who manages members may reset an agent's, and can do nothing to a staff account's.
    expect(await said(resetSecondStep(managesMembers, otherStaff.MemberKey, "lost phone", "yes"))).toBe("Not found.");
    expect(await said(resetSecondStep(otherStaff, otherStaff.MemberKey, "lost phone", "yes"))).toBe("You cannot reset your own second step. Another member of staff can.");
    expect(await said(resetSecondStep(m, m.MemberKey, "lost phone", "yes"))).toBe("Not found.");
    expect(await said(resetSecondStep(null, m.MemberKey, "lost phone", "yes"))).toBe("Not found.");
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
    expect((await resetSecondStep(managesMembers, m.MemberKey, "lost phone", "yes")).link).toMatch(/\/second-step\/set-up\/[\w-]{43}$/);
    expect((await resetSecondStep(staff, otherStaff.MemberKey, "lost phone", "yes")).link).toBeTruthy();
    // Who has one is shown to whoever may act on the account, and to nobody else.
    const seenBy = async (viewer: Member, of: Member) => (await listMembers(viewer, { q: of.MemberEmail }))![0]!.secondStep;
    expect([await seenBy(managesMembers, plain), await seenBy(managesMembers, otherStaff), await seenBy(staff, otherStaff)]).toEqual([false, null, false]);
  });

  it("lets the member back in only with the link and their password together, and only to set a new one up", async () => {
    const { m, key: oldKey, codes: oldCodes } = await withSecondStep();
    await browserOf(m, oldKey);
    const from = { ip: "192.0.2.61", userAgent: "test" };
    const token = tokenOf(await resetSecondStep(staff, m.MemberKey, "Lost their phone and their codes", "yes", from));
    // Signed out everywhere, on the record with who did it and from where, and the member's page says so.
    expect([await sessions(m), await secondStepOf(m.OsmlsUserId)]).toEqual([0, "waiting"]);
    const [entry] = (await getAccountEvents(staff, m))!;
    expect([entry!.Kind, entry!.ByName, entry!.IpAddress]).toEqual(["Second step reset by staff", staff.MemberFullName, from.ip]);

    // The old password alone: no session, and nothing that finishes the sign-in. The old authenticator and codes are dead.
    const marker = await passwordStep(m);
    for (const [code, kind] of [[codeFor(oldKey), "code"], [oldCodes[0], "recovery"]] as const) expect((await completeSecondStep(code, kind, { marker })).ok).toBe(false);
    expect(await sessions(m)).toBe(0);
    await forget(m);
    // The link alone, with a guess at the password: refused, counted, and the link is not spent by it.
    expect(await said(signInWithSetUpLink(token, "a guess at the password"))).toContain("This link and password do not open the account.");
    expect([await sessions(m), await tries(m), await lastEvent(m)]).toEqual([0, 1, "Sign-in refused: wrong password"]);
    // A made-up link with the right password: refused.
    expect(await said(signInWithSetUpLink("x".repeat(43), PASSWORD))).toContain("This link and password do not open the account.");
    expect(await sessions(m)).toBe(0);

    // Both together: in, as far as setting a new one up and no further.
    request.cookie = (await signInWithSetUpLink(token, PASSWORD)).marker;
    expect([await sessions(m), await lastEvent(m), await tries(m)]).toEqual([1, "Signed in with a set-up link", 0]);
    expect(await getCurrentMember()).toBeNull();
    expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(true);
    // The link is spent, and meanwhile the password alone opens nothing anywhere else.
    expect(await said(signInWithSetUpLink(token, PASSWORD))).toContain("This link and password do not open the account.");
    expect(await signInWithPassword(m.MemberEmail, PASSWORD)).toEqual({ ok: false, reason: "no-match" });
    expect([await sessions(m), await lastEvent(m)]).toEqual([1, "Sign-in refused: second step not set up"]);
    await forget(m);

    const setUp = await startSecondStep(PASSWORD);
    await confirmSecondStep(codeFor(setUp.key));
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
    // Turning it on begins a new session and ends the one it was done in; with the new one, everything opens.
    await browserOf(m, setUp.key);
    expect((await getCurrentMember())?.MemberKey).toBe(m.MemberKey);
    request.cookie = "";
    const again = await passwordStep(m);
    expect((await completeSecondStep(codeFor(oldKey), "code", { marker: again })).ok).toBe(false);
    expect((await completeSecondStep(codeFor(setUp.key), "code", { marker: again })).ok).toBe(true);
  });

  it("has its link ended when the member's sign-in address changes, and when their account is locked down", async () => {
    const refused = "This link and password do not open the account.";
    const { m } = await withSecondStep();
    // Sent to an address that then turns out not to be safe: staff change it. The link that went there is dead.
    const sentToOld = tokenOf(await resetSecondStep(staff, m.MemberKey, "lost phone", "yes"));
    const moved = `two-step-${run}-moved@osmls.example`;
    await changeMemberEmail(staff, m.MemberKey, moved);
    expect(await said(signInWithSetUpLink(sentToOld, PASSWORD))).toContain(refused);
    expect([await sessions(m), await secondStepOf(m.OsmlsUserId)]).toEqual([0, "waiting"]);
    // Still waiting, and the password alone still opens nothing. A link staff send now works.
    const sentToNew = tokenOf(await resetSecondStep(staff, m.MemberKey, "address changed", "yes"));
    // Locked down before it is used: that link is dead too.
    await lockDownAccount(staff, m.MemberKey, "test");
    expect(await said(signInWithSetUpLink(sentToNew, PASSWORD))).toContain(refused);
    expect(await sessions(m)).toBe(0);
    const [security] = await db.select().from(accountSecurity).where(eq(accountSecurity.UserId, m.OsmlsUserId));
    expect([security!.SecondStepSetupLink, security!.SecondStepSetupLinkExpires, security!.SecondStepSetupPending, security!.LockedDown]).toEqual([null, null, true, true]);
  });

  it("leaves someone who used the link and did not finish needing staff again, not a way in", async () => {
    const { m } = await withSecondStep();
    const token = tokenOf(await resetSecondStep(staff, m.MemberKey, "test", "yes"));
    await signInWithSetUpLink(token, PASSWORD);
    await db.delete(session).where(eq(session.userId, m.OsmlsUserId));
    // They closed the browser. The password alone opens nothing, and the link is spent.
    expect(await signInWithPassword(m.MemberEmail, PASSWORD)).toEqual({ ok: false, reason: "no-match" });
    expect(await sessions(m)).toBe(0);
    await forget(m);
    expect(await said(signInWithSetUpLink(token, PASSWORD))).toContain("This link and password do not open the account.");
    // Staff reset again, and the new link works.
    const second = tokenOf(await resetSecondStep(staff, m.MemberKey, "did not finish", "yes"));
    request.cookie = (await signInWithSetUpLink(second, PASSWORD)).marker;
    const setUp = await startSecondStep(PASSWORD);
    await confirmSecondStep(codeFor(setUp.key));
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
  });

  it("is the only way back for someone who lost their password and their authenticator: no run of emailed links resets both", async () => {
    const { m, key: oldKey } = await withSecondStep();
    // Whoever holds the mailbox asks for a password link, and sets a new password with it.
    await setPasswordWithLink(tokenOf(await sendPasswordLink(staff, m.MemberKey)), "set by whoever has the mailbox");
    // It signs in nowhere: the second step is still asked for, and they have no way to give it or to set one up.
    const marker = await passwordStep(m, "set by whoever has the mailbox");
    expect((await completeSecondStep("000000", "code", { marker })).ok).toBe(false);
    expect(await sessions(m)).toBe(0);
    expect(await said(signInWithSetUpLink("y".repeat(43), "set by whoever has the mailbox"))).toContain("This link and password do not open the account.");
    request.cookie = marker;
    expect(await said(startSecondStep("set by whoever has the mailbox"))).toBe("redirect:/sign-in");
    request.cookie = "";
    expect(await secondStepOf(m.OsmlsUserId)).toBe("on");
    await forget(m);
    // Only after staff, having confirmed who they are dealing with, reset it does the member get back in.
    const token = tokenOf(await resetSecondStep(staff, m.MemberKey, "Confirmed by telephone", "yes"));
    request.cookie = (await signInWithSetUpLink(token, "set by whoever has the mailbox")).marker;
    const setUp = await startSecondStep("set by whoever has the mailbox");
    await confirmSecondStep(codeFor(setUp.key));
    request.cookie = "";
    const again = await passwordStep(m, "set by whoever has the mailbox");
    expect((await completeSecondStep(codeFor(oldKey), "code", { marker: again })).ok).toBe(false);
    expect((await completeSecondStep(codeFor(setUp.key), "code", { marker: again })).ok).toBe(true);
  });
});

describe("a device the member trusts", () => {
  /** Signs in with the password and a code, ticking "Trust this device". Returns what the browser then carries. */
  async function trusting(m: Member, key: string, password = PASSWORD) {
    const marker = await passwordStep(m, password);
    const done = await completeSecondStep(codeFor(key), "code", { marker, trust: true });
    if (!done.ok) throw new Error(`expected to sign in, got ${JSON.stringify(done)}`);
    return done.cookies;
  }
  const signIn = (m: Member, cookie?: string, password = PASSWORD) => signInWithPassword(m.MemberEmail, password, { cookie });
  const asksForCode = async (m: Member, cookie?: string, password = PASSWORD) => {
    const result = await signIn(m, cookie, password);
    await forget(m);
    return !result.ok && result.reason === "second-step";
  };

  it("signs in with the password alone, on that device and no other, and still not without the password", async () => {
    const { m, key } = await withSecondStep();
    const cookie = await trusting(m, key);
    expect(cookie).toMatch(/trust_device/);
    const before = await sessions(m);
    expect(await signIn(m, cookie)).toEqual({ ok: true, mustChangePassword: false });
    expect([await sessions(m), await lastEvent(m), await tries(m)]).toEqual([before + 1, "Signed in on a trusted device", 0]);
    // Another browser, with no mark, is asked for a code. So is one that did not tick the box.
    expect(await asksForCode(m)).toBe(true);
    const marker = await passwordStep(m);
    const plain = await completeSecondStep(codeFor(key), "code", { marker });
    expect(plain.ok && plain.cookies).not.toMatch(/trust_device/);
    // The mark is not a way in by itself: the password is still needed, and a wrong one is refused and counted.
    expect(await signIn(m, cookie, "not the password at all")).toEqual({ ok: false, reason: "no-match" });
    expect(await tries(m)).toBe(1);
    // Nor is it another member's.
    const { m: other } = await withSecondStep();
    expect(await asksForCode(other, cookie)).toBe(true);
  });

  it("is spared the code for 30 days after the account last gave one, and not a day longer however often it signs in", async () => {
    const { m, key } = await withSecondStep();
    const cookie = await trusting(m, key);
    const provedAt = async () => (await db.select().from(accountSecurity).where(eq(accountSecurity.UserId, m.OsmlsUserId)))[0]!.SecondStepProvedAt!;
    const daysAgo = (days: number) => db.update(accountSecurity).set({ SecondStepProvedAt: new Date(Date.now() - days * 24 * 60 * MINUTE) }).where(eq(accountSecurity.UserId, m.OsmlsUserId));
    expect(Date.now() - (await provedAt()).getTime()).toBeLessThan(MINUTE);
    // Signing in on the trusted device does not start the time again.
    // (The mark a trusted browser carries is renewed each time it signs in; `device` is that browser, keeping the newest.)
    const device = { cookie };
    const here = () => signInWithPassword(m.MemberEmail, PASSWORD, { cookie: device.cookie, given: (cookies) => void (/trust_device/.test(cookies) && (device.cookie = cookies)) });
    await daysAgo(29);
    const before = await provedAt();
    expect(await here()).toMatchObject({ ok: true });
    expect(await here()).toMatchObject({ ok: true });
    expect(device.cookie).not.toBe(cookie);
    expect((await provedAt()).getTime()).toBe(before.getTime());
    // Thirty days on, the same device is asked for a code, though it signed in only "yesterday".
    await daysAgo(30);
    const open = await sessions(m);
    const asked = await here();
    if (asked.ok || asked.reason !== "second-step") throw new Error(`expected to be asked for a code, got ${JSON.stringify(asked)}`);
    const marker = asked.marker;
    expect(await sessions(m)).toBe(open);
    // Giving the code starts the thirty days again, and the device is trusted as before without ticking anything.
    expect((await completeSecondStep(codeFor(key), "code", { marker })).ok).toBe(true);
    expect(Date.now() - (await provedAt()).getTime()).toBeLessThan(MINUTE);
    expect(await here()).toMatchObject({ ok: true });
    expect(await lastEvent(m)).toBe("Signed in on a trusted device");
    // A wrong code starts nothing again.
    await daysAgo(45);
    const again = await passwordStep(m);
    expect((await completeSecondStep("not-a-code", "recovery", { marker: again })).ok).toBe(false);
    expect(Date.now() - (await provedAt()).getTime()).toBeGreaterThan(44 * 24 * 60 * MINUTE);
  });

  it("is trusted no longer once the account's protection changes: password, authenticator, a reset, a lock-down, or the member's own word", async () => {
    // The member changes their own password.
    let { m, key } = await withSecondStep();
    let cookie = await trusting(m, key);
    await browserOf(m, key);
    await changeOwnPassword(PASSWORD, "a second password for two steps");
    expect(await asksForCode(m, cookie, "a second password for two steps")).toBe(true);

    // They replace their authenticator.
    ({ m, key } = await withSecondStep());
    cookie = await trusting(m, key);
    await browserOf(m, key);
    const setUp = await startSecondStep(PASSWORD, codeFor(key));
    await confirmSecondStep(codeFor(setUp.key));
    request.cookie = "";
    expect(await asksForCode(m, cookie)).toBe(true);

    // Staff reset their second step: the password and the old mark together open nothing.
    ({ m, key } = await withSecondStep());
    cookie = await trusting(m, key);
    await resetSecondStep(staff, m.MemberKey, "lost phone", "yes");
    const afterReset = await signIn(m, cookie);
    expect(afterReset.ok).toBe(false);
    expect(await sessions(m)).toBe(0);
    await forget(m);

    // Staff lock the account down, and then let the member back in.
    ({ m, key } = await withSecondStep());
    cookie = await trusting(m, key);
    await lockDownAccount(staff, m.MemberKey, "test");
    await setPasswordWithLink(tokenOf(await sendPasswordLink(staff, m.MemberKey)), "chosen after the lock-down");
    expect(await asksForCode(m, cookie, "chosen after the lock-down")).toBe(true);

    // A password link is sent, a device is trusted after that, and then the link is used. That device was trusted
    // under the old password, and is not under the new.
    ({ m, key } = await withSecondStep());
    const link = tokenOf(await sendPasswordLink(staff, m.MemberKey));
    cookie = await trusting(m, key);
    expect(await signIn(m, cookie)).toMatchObject({ ok: true });
    await setPasswordWithLink(link, "set by the link, after the trust");
    expect(await asksForCode(m, cookie, "set by the link, after the trust")).toBe(true);

    // The member says so, from their account page.
    ({ m, key } = await withSecondStep());
    cookie = await trusting(m, key);
    await browserOf(m, key);
    await forgetOwnTrustedDevices();
    expect(await lastEvent(m)).toBe("Trusted devices forgotten");
    request.cookie = "";
    expect(await asksForCode(m, cookie)).toBe(true);
  });

  it("is not offered, and is not honoured where it was given before, once the MLS switches it off", async () => {
    const { m, key } = await withSecondStep();
    const cookie = await trusting(m, key);
    try {
      await saveSignInSettings(staff, "nobody", "no", (await latestSignInSettings()).version, "for the test");
      // A device trusted before is asked for a code.
      expect(await asksForCode(m, cookie)).toBe(true);
      // And ticking the box now gives no mark.
      const marker = await passwordStep(m);
      const done = await completeSecondStep(codeFor(key), "code", { marker, trust: true });
      expect(done.ok && done.cookies).not.toMatch(/trust_device/);
    } finally {
      await saveSignInSettings(staff, "nobody", "yes", (await latestSignInSettings()).version, "after the test");
    }
  });
});

describe("the MLS's rule about who must have a second step", () => {
  const set = async (to: "nobody" | "staff" | "everyone", by = staff, trusted: "yes" | "no" = "yes") => saveSignInSettings(by, to, trusted, (await latestSignInSettings()).version, "for the test");

  it("is changed only by whoever manages staff, with a reason, and is kept as a record", async () => {
    const managesSettings = await add("staff", ["settings", "members"]);
    expect(await said(set("staff", managesSettings))).toBe("Not found.");
    expect(await said(saveSignInSettings(staff, "staff", "yes", (await latestSignInSettings()).version, ""))).toBe("Give a reason.");
    expect(await said(saveSignInSettings(staff, "some", "yes", (await latestSignInSettings()).version, "x"))).toBe("Choose who must have a second step.");
    expect(await said(saveSignInSettings(staff, "nobody", "perhaps", (await latestSignInSettings()).version, "x"))).toBe("Choose whether a device may be trusted.");
    expect((await latestSignInSettings()).secondStepRequiredFor).toBe("nobody");
  });

  it("holds those it covers who have none to setting one up, and lets nobody it covers turn theirs off", async () => {
    const agent = await add();
    const without = await add("staff", ["members"]);
    const { m: withOne, key } = await withSecondStep("staff", ["members"]);
    const feed = await createDataConsumer(staff, { name: `Two-step test ${run}`, feed: "public" });
    try {
      await set("staff");
      // Staff with none: their password signs them in, as far as setting one up.
      await browserOf(without);
      expect(await getCurrentMember()).toBeNull();
      expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(true);
      const setUp = await startSecondStep(PASSWORD);
      await confirmSecondStep(codeFor(setUp.key));
      await browserOf(without, setUp.key);
      expect((await getCurrentMember())?.MemberKey).toBe(without.MemberKey);
      // Staff with one carry on, and cannot turn it off.
      await browserOf(withOne, key);
      expect((await getCurrentMember())?.MemberKey).toBe(withOne.MemberKey);
      expect(await said(turnOffSecondStep(PASSWORD, codeFor(key)))).toBe("This MLS requires a second step for your account, so it cannot be turned off.");
      // An agent is not asked.
      await browserOf(agent);
      expect((await getCurrentMember())?.MemberKey).toBe(agent.MemberKey);

      await set("everyone");
      expect(await getCurrentMember()).toBeNull();
      expect((await getMemberSettingUp()).mustSetUpSecondStep).toBe(true);
      // A feed's reader is software, not a person signing in: its token works as before, under every setting.
      expect((await consumerFor(`Bearer ${feed.token}`))?.ConsumerKey).toBe(feed.consumer.ConsumerKey);
    } finally {
      await set("nobody");
      await revokeDataConsumer(staff, feed.consumer.ConsumerKey);
    }
    expect((await getCurrentMember())?.MemberKey).toBe(agent.MemberKey);
  });
});

describe("an administrator the operator restores", () => {
  it("is let back in without their second step, which goes with their password", async () => {
    const { m } = await withSecondStep("staff", ["staff"]);
    const { link } = await restoreAdministrator(m.MemberEmail);
    expect(await secondStepOf(m.OsmlsUserId)).toBe("off");
    await setPasswordWithLink(link.split("/").pop()!, "restored by the operator");
    expect(await signInWithPassword(m.MemberEmail, "restored by the operator")).toEqual({ ok: true, mustChangePassword: false });
    const [security] = await db.select().from(accountSecurity).where(and(eq(accountSecurity.UserId, m.OsmlsUserId)));
    expect(security?.SecondStepSetupPending ?? false).toBe(false);
    expect((await db.select().from(user).where(eq(user.id, m.OsmlsUserId)))[0]!.twoFactorEnabled).toBe(false);
  });
});
