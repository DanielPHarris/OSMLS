/*
 * Signing in, against the test database: how many wrong passwords an account
 * is allowed before more are refused, that the right password is refused too
 * while that lasts, and that an ordinary sign-in is untouched.
 *
 * Time is given to the function, so nothing waits.
 */
import { eq, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { member, session, signInAttempt, user } from "../src/db/schema";
import { SIGN_IN_FAILURES_ALLOWED, SIGN_IN_WINDOW_MINUTES } from "../src/lib/rules/local";
import { signInWithPassword } from "../src/lib/sign-in";

const MINUTE = 60 * 1000;
const JORDAN = "jordan.okafor@osmls.example";
const PRIYA = "priya.nair@osmls.example";
const password = process.env.DEMO_PASSWORD!;
const start = new Date();
const after = (minutes: number) => new Date(start.getTime() + minutes * MINUTE);
const sessionsOf = async (email: string) => (await db.select({ id: session.id }).from(session).innerJoin(user, eq(user.id, session.userId)).where(eq(user.email, email))).length;
const wrong = (email: string, at: Date, n = 1) => Promise.all(Array.from({ length: n }, (_, i) => signInWithPassword(email, `not-the-password-${i}`, { now: at })));

beforeEach(() => db.delete(signInAttempt).where(like(signInAttempt.Email, "%@osmls.example")));
afterAll(() => pool.end());

describe("signing in", () => {
  it("works with the right password, and a wrong one says only that they do not match", async () => {
    const before = await sessionsOf(JORDAN);
    expect(await signInWithPassword(JORDAN, "not-the-password", { now: start })).toEqual({ ok: false, reason: "no-match" });
    expect(await signInWithPassword("no.such.member@osmls.example", password, { now: start })).toEqual({ ok: false, reason: "no-match" });
    expect(await sessionsOf(JORDAN)).toBe(before);
    expect(await signInWithPassword(JORDAN, password, { now: start })).toEqual({ ok: true, mustChangePassword: false });
    expect(await sessionsOf(JORDAN)).toBe(before + 1);
  });

  it("tells a suspended member, once their password has matched, that their access is suspended", async () => {
    const status = (to: string) => db.update(member).set({ MemberStatus: to }).where(eq(member.MemberEmail, PRIYA));
    await status("Inactive");
    try {
      // A wrong password learns nothing about the account, suspended or not.
      expect(await signInWithPassword(PRIYA, "not-the-password", { now: start })).toEqual({ ok: false, reason: "no-match" });
      expect(await signInWithPassword(PRIYA, password, { now: start })).toEqual({ ok: false, reason: "no-access" });
    } finally {
      await status("Active");
    }
  });

  it("refuses more attempts on an account after too many wrong passwords, the right password included", async () => {
    const before = await sessionsOf(JORDAN);
    for (let i = 0; i < SIGN_IN_FAILURES_ALLOWED; i++) expect((await wrong(JORDAN, after(i)))[0]).toEqual({ ok: false, reason: "no-match" });

    // The next guess is not even tried, and neither is the right password: guessing has stopped.
    expect(await signInWithPassword(JORDAN, "another-guess", { now: after(6) })).toEqual({ ok: false, reason: "too-many", retryInMinutes: SIGN_IN_WINDOW_MINUTES - 6 });
    expect(await signInWithPassword(JORDAN, password, { now: after(7) })).toMatchObject({ ok: false, reason: "too-many" });
    expect(await sessionsOf(JORDAN)).toBe(before);
    // Capital letters and spaces around the address do not make it another account.
    expect(await signInWithPassword(`  ${JORDAN.toUpperCase()} `, password, { now: after(7) })).toMatchObject({ ok: false, reason: "too-many" });

    // Another member is not affected.
    expect(await signInWithPassword(PRIYA, password, { now: after(7) })).toEqual({ ok: true, mustChangePassword: false });

    // Once the earliest wrong password is old enough, signing in works again.
    expect(await signInWithPassword(JORDAN, password, { now: after(SIGN_IN_WINDOW_MINUTES + 1) })).toEqual({ ok: true, mustChangePassword: false });
    expect(await sessionsOf(JORDAN)).toBe(before + 1);
  });

  it("starts the count again after a successful sign-in", async () => {
    await wrong(JORDAN, start, SIGN_IN_FAILURES_ALLOWED - 1);
    expect(await signInWithPassword(JORDAN, password, { now: after(1) })).toEqual({ ok: true, mustChangePassword: false });
    // A full allowance again, not one.
    for (let i = 0; i < SIGN_IN_FAILURES_ALLOWED; i++) expect((await wrong(JORDAN, after(2)))[0]).toEqual({ ok: false, reason: "no-match" });
    expect(await signInWithPassword(JORDAN, password, { now: after(3) })).toMatchObject({ ok: false, reason: "too-many" });
  });

  it("tries no more than the allowance when many guesses arrive at once", async () => {
    const results = await wrong(JORDAN, start, 40);
    expect(results.filter((r) => !r.ok && r.reason === "no-match")).toHaveLength(SIGN_IN_FAILURES_ALLOWED);
    expect(results.filter((r) => !r.ok && r.reason === "too-many")).toHaveLength(40 - SIGN_IN_FAILURES_ALLOWED);
  });

  it("treats an address that has no account exactly as one that has", async () => {
    const nobody = "nobody.here@osmls.example";
    const results = await wrong(nobody, start, SIGN_IN_FAILURES_ALLOWED + 2);
    expect(results.filter((r) => !r.ok && r.reason === "too-many")).toHaveLength(2);
  });

  it("deletes attempts more than a day old the next time anyone tries to sign in", async () => {
    await wrong("old.attempt@osmls.example", start, 2);
    // They are on record now. Nothing in this test moves a clock: what removes them is the later attempt below.
    expect(await db.select().from(signInAttempt).where(eq(signInAttempt.Email, "old.attempt@osmls.example"))).toHaveLength(2);
    await wrong(JORDAN, after(25 * 60), 1);
    expect(await db.select().from(signInAttempt).where(eq(signInAttempt.Email, "old.attempt@osmls.example"))).toEqual([]);
  });
});
