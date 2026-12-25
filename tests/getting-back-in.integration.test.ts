/*
 * Getting back in, against the test database: "Forgot password?" for members,
 * and the operator's way to restore an administrator. Email is stood in for
 * here, and nothing is sent.
 */
import { randomUUID } from "node:crypto";
import { desc, and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool } from "../src/db";
import { account, accountEvent, accountSecurity, historyTransactional, member, office, session, signInAttempt, user, verification, type Member } from "../src/db/schema";
import type { Mail } from "../src/lib/mail";
import { changeMemberEmail, createMember, lockDownAccount, restoreAdministrator, sendForgottenPasswordLink, sendPasswordLink, setCapabilities, setMemberStatus, setPasswordWithLink } from "../src/lib/members";
import { FORGOTTEN_LINKS_PER_HOUR, SIGN_IN_FAILURES_ALLOWED } from "../src/lib/rules/local";
import { signInWithPassword } from "../src/lib/sign-in";

const post = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string }[], on: true, broken: false }));
vi.mock("../src/lib/mail", async (original) => {
  const real = await original<typeof import("../src/lib/mail")>();
  return {
    ...real,
    mailEnabled: () => post.on,
    sendMail: async (mail: Mail) => {
      if (post.broken) throw new real.MailError("no", new Error("down"));
      post.sent.push(mail);
    },
  };
});

const run = Date.now();
let staff: Member;
let officeKey: string;
let serial = 0;
async function add(role: "agent" | "staff" = "agent", capabilities?: string[]) {
  const n = ++serial;
  const values = { firstName: "Back", lastName: `In${n}`, email: `back-${run}-${n}@osmls.example`, memberId: `B${run}-${n}`, role, officeKey: role === "agent" ? officeKey : "", phone: "" };
  const { member: made } = await createMember(staff, values);
  if (capabilities) await setCapabilities(staff, made.MemberKey, capabilities, "for the test");
  post.sent.length = 0;
  return fresh(made);
}
const fresh = async (m: Member) => (await db.select().from(member).where(eq(member.MemberKey, m.MemberKey)))[0];
const tokenIn = (text: string) => /\/set-password\/([\w-]{43})/.exec(text)![1];
const links = (m: Member) => db.select().from(verification).where(eq(verification.value, m.OsmlsUserId));
const sessions = async (m: Member) => (await db.select().from(session).where(eq(session.userId, m.OsmlsUserId))).length;
const record = async (m: Member, type: string) =>
  (await db.select().from(historyTransactional).where(and(eq(historyTransactional.ResourceRecordKey, m.MemberKey), eq(historyTransactional.ChangeType, type)))).length;
const signIn = async (m: Member, password: string) => (await signInWithPassword(m.MemberEmail, password)).ok;
async function withPassword(m: Member, password: string) {
  await sendPasswordLink(staff, m.MemberKey);
  await setPasswordWithLink(tokenIn(post.sent.pop()!.text), password);
}

beforeAll(async () => {
  [staff] = await db.select().from(member).where(eq(member.MemberMlsId, "ST0001"));
  [{ OfficeKey: officeKey }] = await db.select().from(office).where(eq(office.OfficeStatus, "Active")).limit(1);
});
beforeEach(() => Object.assign(post, { on: true, broken: false }) && void (post.sent.length = 0));
afterAll(async () => {
  await db.update(member).set({ MemberStatus: "Inactive" }).where(like(member.MemberMlsId, `B${run}-%`));
  await db.delete(signInAttempt).where(like(signInAttempt.Email, `%${run}%`));
  await pool.end();
});

describe("a member who forgot their password", () => {
  it("is emailed a link that works once, ends the earlier one, and signs them out elsewhere", async () => {
    const m = await add();
    await withPassword(m, "the-old-password");
    expect(await signIn(m, "the-old-password")).toBe(true);
    await sendForgottenPasswordLink(m.MemberEmail);
    await sendForgottenPasswordLink(`  ${m.MemberEmail.toUpperCase()} `);
    expect(post.sent.map((s) => [s.to, s.subject])).toEqual(Array(2).fill([m.MemberEmail, "Reset your OSMLS password"]));
    expect(post.sent[0].text).toMatch(/If that was not you, ignore this email: your password has not changed/);
    // Asking changes nothing by itself.
    expect(await signIn(m, "the-old-password")).toBe(true);
    expect(await links(m)).toHaveLength(1);
    const [first, second] = post.sent.map((s) => tokenIn(s.text));
    expect(JSON.stringify(await links(m))).not.toContain(second);
    await expect(setPasswordWithLink(first, "a-brand-new-password")).rejects.toThrow("This link does not work.");
    await setPasswordWithLink(second, "a-brand-new-password");
    expect(await sessions(m)).toBe(0);
    await expect(setPasswordWithLink(second, "another-new-password")).rejects.toThrow("This link does not work.");
    expect([await signIn(m, "the-old-password"), await signIn(m, "a-brand-new-password")]).toEqual([false, true]);
    expect(await record(m, "Password Link Requested")).toBe(2);
  });

  it("is let in at once with the new password, though wrong guesses had stopped the old one", async () => {
    const m = await add();
    await withPassword(m, "the-old-password");
    for (let i = 0; i < SIGN_IN_FAILURES_ALLOWED; i++) await signIn(m, `guess-number-${i}`);
    expect(await signInWithPassword(m.MemberEmail, "the-old-password")).toMatchObject({ reason: "too-many" });
    await sendForgottenPasswordLink(m.MemberEmail);
    await setPasswordWithLink(tokenIn(post.sent[0].text), "a-brand-new-password");
    expect(await signIn(m, "a-brand-new-password")).toBe(true);
  });

  it("is sent no more than so many in an hour, however close together they are asked for", async () => {
    const m = await add();
    // More at once than there are database connections: none may wait for another for ever.
    await Promise.all(Array.from({ length: 30 }, () => sendForgottenPasswordLink(m.MemberEmail)));
    expect(post.sent).toHaveLength(FORGOTTEN_LINKS_PER_HOUR);
    // One that was refused does not spoil the last that was sent.
    expect(await links(m)).toHaveLength(1);
    // Staff can still send one, and an hour later so can the member.
    await sendPasswordLink(staff, m.MemberKey);
    expect(post.sent).toHaveLength(FORGOTTEN_LINKS_PER_HOUR + 1);
    await sendForgottenPasswordLink(m.MemberEmail, { now: new Date(Date.now() + 61 * 60 * 1000) });
    expect(post.sent).toHaveLength(FORGOTTEN_LINKS_PER_HOUR + 2);
  });

  it("is sent nothing when there is no such member, or they are suspended, and is not told so", async () => {
    const m = await add();
    await withPassword(m, "the-old-password");
    await setMemberStatus(staff, m.MemberKey, "Inactive", "left");
    const before = await db.$count(verification);
    for (const asked of [m.MemberEmail, `nobody-${run}@osmls.example`, "", "%", "nonsense", null, { email: m.MemberEmail }]) expect(await sendForgottenPasswordLink(asked)).toBeUndefined();
    expect(post.sent).toEqual([]);
    expect(await db.$count(verification)).toBe(before);
    expect((await fresh(m)).MemberStatus).toBe("Inactive");
  });

  it("stays suspended, if they are suspended before they use the link", async () => {
    const m = await add();
    await sendForgottenPasswordLink(m.MemberEmail);
    await setMemberStatus(staff, m.MemberKey, "Inactive", "left");
    await setPasswordWithLink(tokenIn(post.sent[0].text), "a-brand-new-password");
    expect((await fresh(m)).MemberStatus).toBe("Inactive");
  });

  it("is never sent a link at an address that is no longer theirs", async () => {
    const m = await add();
    const changed = `moved-${run}@osmls.example`;
    await Promise.all([changeMemberEmail(staff, m.MemberKey, changed), sendForgottenPasswordLink(m.MemberEmail)]);
    // Whichever came first, no link sent to the old address still works.
    for (const { text } of post.sent) await expect(setPasswordWithLink(tokenIn(text), "a-brand-new-password")).rejects.toThrow("This link does not work.");
  });

  it("asks staff where email is off, and a broken mail server is logged without saying whose", async () => {
    const m = await add();
    const before = await links(m);
    post.on = false;
    await sendForgottenPasswordLink(m.MemberEmail);
    expect(await links(m)).toEqual(before);
    Object.assign(post, { on: true, broken: true });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await sendForgottenPasswordLink(m.MemberEmail);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({ level: "error", event: "password-link-not-emailed", at: expect.any(String) });
    log.mockRestore();
  });
});


describe("an account staff have locked down", () => {
  const from = { ip: "192.0.2.44", userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0" };

  it("is not let back in by “Forgot password?”, only by a link staff send, and says nothing different to whoever asks", async () => {
    const m = await add();
    await withPassword(m, "the password that was stolen");
    await lockDownAccount(staff, m.MemberKey, "Password found in someone else's hands", from);
    // The lock-down is on the record with where the member of staff was.
    const [locked] = await db.select().from(accountEvent).where(and(eq(accountEvent.UserId, m.OsmlsUserId), eq(accountEvent.Kind, "Account locked down")));
    expect([locked.IpAddress, locked.UserAgent, locked.ByMemberKey]).toEqual([from.ip, from.userAgent, staff.MemberKey]);

    // Whoever holds the mailbox asks, as often as they like: nothing is sent, made or recorded, and the answer is the same as for anyone.
    post.sent.length = 0;
    expect(await sendForgottenPasswordLink(m.MemberEmail)).toBe(await sendForgottenPasswordLink(`nobody-${run}@osmls.example`));
    await sendForgottenPasswordLink(m.MemberEmail);
    expect(post.sent).toEqual([]);
    expect(await links(m)).toHaveLength(0);
    expect(await record(m, "Password Link Requested")).toBe(0);
    expect(await signIn(m, "the password that was stolen")).toBe(false);

    // Staff, sure of who they are dealing with, send a link. Asking on the sign-in page still does nothing, and does not replace it.
    await sendPasswordLink(staff, m.MemberKey);
    const staffLink = tokenIn(post.sent.pop()!.text);
    const [held] = await links(m);
    await sendForgottenPasswordLink(m.MemberEmail);
    expect(post.sent).toEqual([]);
    expect(await links(m)).toEqual([held]);

    // Using the link staff sent lets them in and ends the lock-down: from then on they can help themselves again.
    await setPasswordWithLink(staffLink, "chosen by its rightful owner");
    expect(await signIn(m, "chosen by its rightful owner")).toBe(true);
    await sendForgottenPasswordLink(m.MemberEmail);
    expect(post.sent.map((sent) => sent.subject)).toEqual(["Reset your OSMLS password"]);
  });

  it("is not ended by a link from before it that finishes late, and the password such a link sets opens nothing", async () => {
    const m = await add();
    await withPassword(m, "the password that was stolen");
    // A link made before the lock-down: sent by staff then, or asked for by whoever has the mailbox.
    await sendPasswordLink(staff, m.MemberKey);
    const early = tokenIn(post.sent.pop()!.text);
    const [kept] = await links(m);
    await lockDownAccount(staff, m.MemberKey, "Password found in someone else's hands");
    expect(await links(m)).toHaveLength(0);
    // As if that link was already being spent when the account was locked, and so was still there to finish.
    await db.insert(verification).values(kept);
    await setPasswordWithLink(early, "set by a link from before");

    // It set a password. The lock-down stands, and that password signs in nowhere.
    const locked = async () => (await db.select().from(accountSecurity).where(eq(accountSecurity.UserId, m.OsmlsUserId)))[0]!.LockedDown;
    expect(await locked()).toBe(true);
    expect(await signInWithPassword(m.MemberEmail, "set by a link from before")).toEqual({ ok: false, reason: "no-match" });
    expect(await sessions(m)).toBe(0);
    const [newest] = await db.select().from(accountEvent).where(eq(accountEvent.UserId, m.OsmlsUserId)).orderBy(desc(accountEvent.EventKey)).limit(1);
    expect(newest.Kind).toBe("Sign-in refused: account locked down");
    // Being refused for the lock-down does not wipe the count of tries at this address.
    expect((await db.select().from(signInAttempt).where(eq(signInAttempt.Email, m.MemberEmail))).length).toBeGreaterThan(0);
    post.sent.length = 0;
    await sendForgottenPasswordLink(m.MemberEmail);
    expect(post.sent).toEqual([]);

    // Only the link staff send while it is locked ends it, and replaces whatever password was there.
    await db.delete(signInAttempt).where(eq(signInAttempt.Email, m.MemberEmail));
    await sendPasswordLink(staff, m.MemberKey);
    await setPasswordWithLink(tokenIn(post.sent.pop()!.text), "chosen by its rightful owner");
    expect(await locked()).toBe(false);
    expect(await signIn(m, "set by a link from before")).toBe(false);
    expect(await signIn(m, "chosen by its rightful owner")).toBe(true);
  });

  it("is ended only by the last link staff sent, not by one they sent before it", async () => {
    const m = await add();
    await withPassword(m, "the password that was stolen");
    await lockDownAccount(staff, m.MemberKey, "test");
    await sendPasswordLink(staff, m.MemberKey);
    const first = tokenIn(post.sent.pop()!.text);
    const [kept] = await links(m);
    await sendPasswordLink(staff, m.MemberKey);
    const second = tokenIn(post.sent.pop()!.text);
    // The first is replaced by the second; were it somehow still to be finished, it would end nothing.
    await db.insert(verification).values(kept);
    await setPasswordWithLink(first, "from the link that was replaced");
    expect(await signIn(m, "from the link that was replaced")).toBe(false);
    await setPasswordWithLink(second, "from the link that stands");
    expect(await signIn(m, "from the link that stands")).toBe(true);
  });

  it("stays locked down through a change of sign-in address, until the link sent to the new one is used", async () => {
    const m = await add();
    await withPassword(m, "the password that was stolen");
    await lockDownAccount(staff, m.MemberKey, "Mailbox taken over as well");
    const moved = `back-${run}-moved@osmls.example`;
    await changeMemberEmail(staff, m.MemberKey, moved);
    post.sent.length = 0;
    await sendForgottenPasswordLink(moved);
    await sendForgottenPasswordLink(m.MemberEmail);
    expect(post.sent).toEqual([]);
    await sendPasswordLink(staff, m.MemberKey);
    expect(post.sent.map((sent) => sent.to)).toEqual([moved]);
    await setPasswordWithLink(tokenIn(post.sent.pop()!.text), "chosen at the new address");
    expect((await signInWithPassword(moved, "chosen at the new address")).ok).toBe(true);
  });
});

describe("an administrator the operator restores", () => {
  it("gets in by the new link alone: the old password, links and sessions all stop", async () => {
    const m = await add("staff", ["staff"]);
    await withPassword(m, "the-old-password");
    expect(await signIn(m, "the-old-password")).toBe(true);
    await sendPasswordLink(staff, m.MemberKey);
    const earlier = tokenIn(post.sent.pop()!.text);
    for (let i = 0; i < SIGN_IN_FAILURES_ALLOWED; i++) await signIn(m, `guess-number-${i}`);

    const before = await fresh(m);
    const { link } = await restoreAdministrator(` ${m.MemberEmail.toUpperCase()} `);
    expect(await sessions(m)).toBe(0);
    expect(await signInWithPassword(m.MemberEmail, "the-old-password")).toEqual({ ok: false, reason: "no-match" });
    await expect(setPasswordWithLink(earlier, "a-brand-new-password")).rejects.toThrow("This link does not work.");
    await setPasswordWithLink(tokenIn(link), "a-brand-new-password");
    expect(await signIn(m, "a-brand-new-password")).toBe(true);
    // Nothing is emailed, nothing else about them changes, and it is on the record.
    expect(post.sent).toEqual([]);
    expect(await fresh(m)).toEqual(before);
    expect(await record(m, "Access Restored")).toBe(1);
  });

  it("is never left with a password set by an earlier link used at the same moment", async () => {
    // Many attempts, a couple of milliseconds apart: the moment that matters is between the old link being spent and
    // its password being written, which is that short. Five attempts 25 ms apart found it about once in a dozen runs.
    for (let i = 0; i < 40; i++) {
      const m = await add("staff", ["staff"]);
      await sendPasswordLink(staff, m.MemberKey);
      const earlier = tokenIn(post.sent.pop()!.text);
      await Promise.all([setPasswordWithLink(earlier, "set-by-the-old-link").catch(() => {}), new Promise((r) => setTimeout(r, i * 2)).then(() => restoreAdministrator(m.MemberEmail))]);
      expect(await db.select().from(account).where(eq(account.userId, m.OsmlsUserId))).toEqual([]);
      expect(await links(m)).toHaveLength(1);
    }
  });

  it("is no one who is not an administrator now, and nothing of theirs changes", async () => {
    const agent = await add();
    const clerk = await add("staff", ["members", "offices"]);
    const suspended = await add("staff", ["staff"]);
    await setMemberStatus(staff, suspended.MemberKey, "Inactive", "left");
    const all = [agent, clerk, suspended];
    const users = all.map((m) => m.OsmlsUserId);
    const state = async () => [await Promise.all(all.map(fresh)), await db.select().from(verification).where(inArray(verification.value, users)).orderBy(verification.id), await db.select().from(user).where(inArray(user.id, users)).orderBy(user.id)];
    const before = await state();
    await expect(restoreAdministrator(agent.MemberEmail)).rejects.toThrow(/is not an administrator/);
    await expect(restoreAdministrator(clerk.MemberEmail)).rejects.toThrow(/is not an administrator/);
    await expect(restoreAdministrator(suspended.MemberEmail)).rejects.toThrow(/is suspended, and this reinstates no one/);
    await expect(restoreAdministrator(`${randomUUID()}@osmls.example`)).rejects.toThrow(/No member signs in with/);
    // The operator is told whose it could be, and only those.
    const said = await restoreAdministrator(undefined).catch((e: Error) => e.message);
    expect(said).toContain(staff.MemberEmail);
    for (const m of all) expect(said).not.toContain(m.MemberEmail);
    expect(await state()).toEqual(before);
  });
});
