import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { accountSecurity, session, user } from "@/db/schema";
import { recordAccountEvent, type Source } from "./account-events";
import { auth } from "./auth";
import { ListingError } from "./listings";
import { forgetTrustedDevices } from "./members";
import { asStored, passwordProblem } from "./password-rules";
import { getMemberChoosingPassword } from "./session";
import { admitAttempt, forgetAttempts } from "./sign-in";

/*
 * What a member does to their own account.
 *
 * A member changes their password by typing the one they have. That is a try at the
 * password like any other, so it is counted with tries at the sign-in form: an open
 * session left on a desk is not a way to guess without limit.
 */

/** Changes the signed-in member's password, and signs them out everywhere but here. */
export async function changeOwnPassword(currentPassword: unknown, newPassword: unknown): Promise<void> {
  const { current } = await getMemberChoosingPassword();
  // The address they sign in with, which is what tries are counted against.
  const [account] = await db.select({ email: user.email }).from(user).where(eq(user.id, current.OsmlsUserId));
  const address = account!.email.trim().toLowerCase();
  if (typeof currentPassword !== "string" || !currentPassword) throw new ListingError("Type your current password.", { current: "Type your current password." });
  const problem = passwordProblem(newPassword, { email: address, name: current.MemberFullName });
  if (problem) throw new ListingError(problem, { password: problem });
  if (newPassword === currentPassword) throw new ListingError("Choose a password different from your current one.", { password: "Choose a password different from your current one." });

  const admitted = await admitAttempt(address);
  if (admitted !== true) {
    const minutes = admitted.retryInMinutes;
    throw new ListingError(`Too many tries at this password. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`);
  }
  const asked = await headers();
  const from = sourceOf(asked);
  try {
    // The library checks the current password, stores the new one, ends every session and starts a fresh one here.
    await auth.api.changePassword({ body: { currentPassword, newPassword: asStored(newPassword as string), revokeOtherSessions: true }, headers: asked });
  } catch {
    await recordAccountEvent(db, { userId: current.OsmlsUserId, kind: "Password change refused: wrong current password", from });
    throw new ListingError("That is not your current password.", { current: "That is not your current password." });
  }
  // A device trusted under the old password is trusted no longer.
  await forgetTrustedDevices(db, current.OsmlsUserId);
  await recordAccountEvent(db, { userId: current.OsmlsUserId, kind: "Password changed", from });
  await forgetAttempts(address);
  await db.update(accountSecurity).set({ PasswordChangeRequired: false, ModificationTimestamp: new Date() }).where(eq(accountSecurity.UserId, current.OsmlsUserId));
}

/**
 * Where a request came from, as whatever stands in front of the installation reports it: the first
 * address it passes on, and the browser's own description. Either can be made up by whoever sends
 * the request, unless something in front replaces them, so they are a help in looking, not proof.
 */
export const sourceOf = (asked: Headers): Source => ({
  ip: asked.get("x-forwarded-for")?.split(",")[0]?.trim() || asked.get("x-real-ip") || null,
  userAgent: asked.get("user-agent"),
});

/** How many other places this member is signed in, for the account page to say what changing a password will end. */
export async function otherSessions(userId: string): Promise<number> {
  const rows = await db.select({ id: session.id }).from(session).where(eq(session.userId, userId));
  return Math.max(0, rows.length - 1);
}
