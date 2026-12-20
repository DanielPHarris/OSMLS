import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { member, signInAttempt } from "@/db/schema";
import { auth } from "./auth";
import { SIGN_IN_FAILURES_ALLOWED, SIGN_IN_WINDOW_MINUTES } from "./rules/local";

/*
 * Signing in with a password, with a limit on guessing.
 *
 * The sign-in form calls the authentication library directly, from the
 * server, and the library's own rate limiter covers only requests that come
 * to it over HTTP. So the limit is kept here, on the one path a password is
 * ever checked on.
 *
 * It is counted for each email address, whether or not it has an account, so
 * the answer says nothing about whether one exists.
 *
 * What it does not do:
 * - It does not limit one visitor trying a single password against many
 *   addresses, or a flood of requests. Whatever stands in front of an
 *   installation still has to deal with those.
 * - Anyone who knows a member's address can keep that member from signing in
 *   for as long as they keep guessing. Setting a new password through a link
 *   starts the count again (src/lib/auth.ts), but so do more guesses.
 *
 * Attempts are deleted when their address signs in or sets a password. Otherwise they are
 * deleted, once a day old, the next time anyone tries to sign in; nothing
 * removes them on a schedule, so with no sign-in attempts they stay.
 */

const MINUTE = 60 * 1000;
const WINDOW = SIGN_IN_WINDOW_MINUTES * MINUTE;
const KEPT = 24 * 60 * MINUTE;

export type SignInResult = { ok: true } | { ok: false; reason: "no-access" } | { ok: false; reason: "no-match" } | { ok: false; reason: "too-many"; retryInMinutes: number };

/**
 * Signs a member in with their email and password. After too many wrong
 * passwords for an address within the window, no password is checked for it,
 * the right one included, until the earliest of them is older than the window.
 */
export async function signInWithPassword(email: string, password: string, options: { now?: Date } = {}): Promise<SignInResult> {
  const now = options.now ?? new Date();
  // The address as an account is found by: without the spaces and capitals a person may type.
  const address = email.trim().toLowerCase().slice(0, 320);

  // Each attempt is counted before its password is checked, one at a time for an address, so that any
  // number arriving together are let through only up to the allowance.
  const admitted = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"osmls:sign-in:" + address}))`);
    await tx.delete(signInAttempt).where(lt(signInAttempt.AttemptedAt, new Date(now.getTime() - KEPT)));
    const recent = await tx
      .select({ at: signInAttempt.AttemptedAt })
      .from(signInAttempt)
      .where(and(eq(signInAttempt.Email, address), gt(signInAttempt.AttemptedAt, new Date(now.getTime() - WINDOW))))
      .orderBy(signInAttempt.AttemptedAt);
    if (recent.length >= SIGN_IN_FAILURES_ALLOWED) {
      // Allowed again once the earliest attempt that counts is older than the window.
      const earliest = recent[recent.length - SIGN_IN_FAILURES_ALLOWED].at;
      return { retryInMinutes: Math.max(1, Math.ceil((earliest.getTime() + WINDOW - now.getTime()) / MINUTE)) };
    }
    await tx.insert(signInAttempt).values({ Email: address, AttemptedAt: now });
    return true as const;
  });
  if (admitted !== true) return { ok: false, reason: "too-many", retryInMinutes: admitted.retryInMinutes };

  let userId: string;
  try {
    userId = (await auth.api.signInEmail({ body: { email: address, password } })).user.id;
  } catch {
    return { ok: false, reason: "no-match" };
  }
  // Signed in: the count starts again.
  await db.delete(signInAttempt).where(eq(signInAttempt.Email, address));
  // A suspended member's password still works, and they are then refused everything (src/lib/session.ts). They are
  // told so here, having proved who they are, and not sent back to an empty form.
  const [who] = await db.select({ status: member.MemberStatus }).from(member).where(eq(member.OsmlsUserId, userId));
  if (who?.status !== "Active") return { ok: false, reason: "no-access" };
  return { ok: true };
}
