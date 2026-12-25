/*
 * What a password must be, and what happens to one accepted under older rules:
 * it still signs its owner in, and is marked so that they must choose another.
 */
import { eq, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { account, accountSecurity, signInAttempt, user } from "../src/db/schema";
import { auth } from "../src/lib/auth";
import { passwordProblem } from "../src/lib/password-rules";
import { signInWithPassword } from "../src/lib/sign-in";

const SAM = "sam.whitfield@osmls.example";
const seeded = process.env.DEMO_PASSWORD!;
const BREACHED = "That password is on a list of passwords known from data breaches, so someone could guess it. Choose another.";

/** Stores a password as it would have been stored when the rules allowed it. */
async function storeAsIfOlder(email: string, password: string) {
  const [who] = await db.select().from(user).where(eq(user.email, email));
  await db.update(account).set({ password: await (await auth.$context).password.hash(password) }).where(eq(account.userId, who!.id));
  return who!.id;
}
const mustChange = async (userId: string) => (await db.select().from(accountSecurity).where(eq(accountSecurity.UserId, userId)))[0]?.PasswordChangeRequired ?? null;

beforeEach(() => db.delete(signInAttempt).where(like(signInAttempt.Email, "%@osmls.example")));
afterAll(async () => {
  await storeAsIfOlder(SAM, seeded);
  await pool.end();
});

describe("what a password must be", () => {
  it("is long enough, and says how long when it is not", () => {
    expect(passwordProblem("fourteen-chars")).toBe("Use at least 15 characters.");
    expect(passwordProblem("fifteen-chars-x")).toBeNull();
    expect(passwordProblem(undefined)).toBe("Use at least 15 characters.");
    expect(passwordProblem("x".repeat(129))).toBe("Use 128 characters or fewer.");
  });

  it("counts each character once, whatever it is written in", () => {
    // Eight emoji are sixteen to a string's own count, and eight to a person.
    expect("🏠".repeat(8).length).toBe(16);
    expect(passwordProblem("🏠".repeat(8))).toBe("Use at least 15 characters.");
    expect(passwordProblem("🏠".repeat(14))).toBe("Use at least 15 characters.");
    expect(passwordProblem("🏠".repeat(15))).toBeNull();
    // And the longest allowed is 128 of them, not 64.
    expect(passwordProblem("🏠".repeat(128))).toBeNull();
    expect(passwordProblem("🏠".repeat(129))).toBe("Use 128 characters or fewer.");
    // One character that a wider folding of the text would turn into eighteen is still one.
    expect(passwordProblem("\uFDFA")).toBe("Use at least 15 characters.");
    expect(passwordProblem("\uFDFA".repeat(15))).toBeNull();
    // A letter typed as two marks is the same password as the letter typed as one.
    expect(passwordProblem("e\u0301".repeat(15))).toBeNull();
    expect(passwordProblem("e\u0301".repeat(14))).toBe("Use at least 15 characters.");
  });

  it("can be set and used at the longest the rules allow, in any script", async () => {
    const longest = "🏠".repeat(128);
    const id = await storeAsIfOlder(SAM, seeded);
    await (await auth.$context).internalAdapter.updatePassword(id, await (await auth.$context).password.hash(longest));
    expect(await signInWithPassword(SAM, longest)).toEqual({ ok: true, mustChangePassword: false });
  });

  it("asks nothing about capitals, digits or symbols", () => {
    expect(passwordProblem("four plain words here")).toBeNull();
  });

  it("is not one known from data breaches, however it is capitalised", () => {
    expect(passwordProblem("passwordpassword")).toBe(BREACHED);
    expect(passwordProblem("PasswordPassword")).toBe(BREACHED);
    expect(passwordProblem("123456789012345")).toBe(BREACHED);
  });

  it("is not the member's own name or email address", () => {
    const refused = "Do not use your own name or email address as your password.";
    expect(passwordProblem("Sam.Whitfield@osmls.example", { email: SAM })).toBe(refused);
    expect(passwordProblem("Maximiliana Featherstonehaugh", { name: "maximiliana featherstonehaugh" })).toBe(refused);
    expect(passwordProblem("sam.whitfield@osmls.example")).toBeNull();
  });

  it("holds the demonstration's own password to the same rules", () => {
    expect(passwordProblem(seeded)).toBeNull();
  });
});

describe("a password accepted under older rules", () => {
  it("still signs its owner in, marked as one that must be replaced", async () => {
    const id = await storeAsIfOlder(SAM, "twelve-chars");
    expect(await signInWithPassword(SAM, "twelve-chars")).toEqual({ ok: true, mustChangePassword: true });
    expect(await mustChange(id)).toBe(true);
  });

  it("is marked the same when it is long enough but known from breaches", async () => {
    const id = await storeAsIfOlder(SAM, "passwordpassword");
    expect(await signInWithPassword(SAM, "passwordpassword")).toEqual({ ok: true, mustChangePassword: true });
    expect(await mustChange(id)).toBe(true);
  });

  it("is not marked by a wrong guess, and the mark goes when a good password signs in", async () => {
    const id = await storeAsIfOlder(SAM, seeded);
    expect(await signInWithPassword(SAM, "short")).toEqual({ ok: false, reason: "no-match" });
    expect(await mustChange(id)).toBe(true);
    expect(await signInWithPassword(SAM, seeded)).toEqual({ ok: true, mustChangePassword: false });
    expect(await mustChange(id)).toBe(false);
  });
});
