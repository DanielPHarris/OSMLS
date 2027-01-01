/*
 * Signing everyone out at once (pnpm sessions:end), run as the command itself
 * against the test database: it asks to be told to go ahead, ends every session
 * and says how many, and touches nothing else about an account.
 */
import { spawnSync } from "node:child_process";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { auth } from "../src/lib/auth";
import { openSessions } from "../src/lib/sessions";

const password = process.env.DEMO_PASSWORD!;
const command = (...args: string[]) => spawnSync("pnpm", ["exec", "tsx", "scripts/end-sessions.ts", ...args], { env: process.env, encoding: "utf8" });
const cookies = (headers: Headers) => headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("=")).join("; ");
const signIn = (email: string) => auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
const signedInAs = async (cookie: string) => (await auth.api.getSession({ headers: { cookie } }))?.user.email ?? null;
const counts = async () => (await db.execute(sql`select (select count(*)::int from account where password is not null) as passwords, (select count(*)::int from "twoFactor") as steps, (select count(*)::int from passkey) as passkeys`)).rows[0];
const signed: { email: string; cookie: string }[] = [];

beforeAll(async () => {
  // Two seeded agents who sign in with the seeded password and no second step.
  const candidates = (await db.execute(sql`
    select u.email from "user" u join "Member" m on m."OsmlsUserId" = u.id
    where m."MemberStatus" = 'Active' and m."OsmlsRole" = 'agent' and coalesce(u."twoFactorEnabled", false) = false order by m."MemberMlsId"`)).rows as { email: string }[];
  for (const { email } of candidates) {
    if (signed.length === 2) break;
    const answer = await signIn(email).catch(() => null);
    if (answer && (answer.response as { token?: string }).token) signed.push({ email, cookie: cookies(answer.headers) });
  }
  expect(signed.length).toBe(2);
});
afterAll(() => pool.end());

describe("signing everyone out", () => {
  it("changes nothing until it is told to go ahead, and says how many sessions are open", async () => {
    const open = await openSessions();
    expect(open).toBeGreaterThanOrEqual(2);
    const asked = command();
    expect(asked.status).toBe(1);
    expect(asked.stderr).toContain(`Nothing was changed. ${open} sessions are open.`);
    expect(asked.stderr).toContain("pnpm sessions:end --yes");
    expect(await openSessions()).toBe(open);
    for (const { email, cookie } of signed) expect(await signedInAs(cookie)).toBe(email);
    // A word it does not know is not taken for a yes.
    expect(command("--yse").status).toBe(1);
    expect(await openSessions()).toBe(open);
  });

  it("ends every session at once, says how many, and leaves passwords and second steps as they were", async () => {
    const open = await openSessions();
    const before = await counts();
    const done = command("--yes");
    expect(done.status).toBe(0);
    expect(done.stdout).toContain(`Ended ${open} sessions. Everyone signs in again.`);
    expect(await openSessions()).toBe(0);
    for (const { cookie } of signed) expect(await signedInAs(cookie)).toBeNull();
    expect(await counts()).toEqual(before);
    // The same password signs each of them in again.
    for (const { email } of signed) expect(((await signIn(email)).response as { token?: string }).token).toBeTruthy();
  });

  it("says so when there was nobody to sign out", async () => {
    await db.execute(sql`delete from session`);
    expect(command("--yes").stdout).toContain("Ended 0 sessions.");
  });
});
