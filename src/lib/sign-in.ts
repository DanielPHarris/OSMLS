import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { accountSecurity, member, passkey, session, signInAttempt, twoFactor, user } from "@/db/schema";
import { recordAccountEvent, type AccountEventKind, type Source } from "./account-events";
import { auth } from "./auth";
import { passwordProblem } from "./password-rules";
import { SIGN_IN_FAILURES_ALLOWED, SIGN_IN_WINDOW_MINUTES, TRUSTED_DEVICE_DAYS } from "./rules/local";
import { latestSignInSettings, secondStepAskedOf } from "./sign-in-settings";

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

export type SignInResult =
  | { ok: true; mustChangePassword: boolean }
  | { ok: false; reason: "no-access" }
  | { ok: false; reason: "no-match" }
  | { ok: false; reason: "too-many"; retryInMinutes: number }
  /** The password was right, and this account has a second step: nobody is signed in until it is given (src/lib/second-step.ts). */
  | { ok: false; reason: "second-step"; marker: string }
  /** The password was right, but this MLS asks a second step of this member and the only one they have is a passkey: they sign in with that. */
  | { ok: false; reason: "use-passkey" };

/** The cookies a response set, as a request would send them back. */
export const cookiesSet = (headers: Headers) => headers.getSetCookie().map((cookie) => cookie.split(";")[0]).filter((cookie) => !cookie.endsWith("=")).join("; ");

/**
 * Signs a member in with their email and password. After too many wrong
 * passwords for an address within the window, no password is checked for it,
 * the right one included, until the earliest of them is older than the window.
 *
 * Where the account has a second step, the right password signs nobody in: the
 * sign-in library makes no session, and gives the browser only a marker of a
 * sign-in half done, good for ten minutes. The count of tries is not started
 * again until the second step is given too.
 *
 * `cookie` is what the browser sent. It matters for one thing: a member who finished an earlier
 * sign-in with "Trust this device" ticked carries a mark of it, and where this MLS allows devices to
 * be trusted, and the account gave a code within the last 30 days, the library, shown that mark,
 * does not ask this browser for a code. Otherwise the mark is not shown to the library at all, so
 * a code is always asked.
 */
export async function signInWithPassword(
  email: string,
  password: string,
  /** `given` is told what the browser was given back, for whoever stands in for a browser: a trusted device's mark is renewed at each sign-in. */
  options: { now?: Date; from?: Source; cookie?: string | null; given?: (cookies: string) => void } = {},
): Promise<SignInResult> {
  const now = options.now ?? new Date();
  // The address as an account is found by: without the spaces and capitals a person may type.
  const address = email.trim().toLowerCase().slice(0, 320);
  // Written to the account's record, where the address is an account. Nothing is kept of a try at one that is not.
  const refused = async (kind: AccountEventKind) => {
    const [whose] = await db.select({ id: user.id }).from(user).where(eq(user.email, address));
    if (whose) await recordAccountEvent(db, { userId: whose.id, kind, from: options.from });
  };

  const admitted = await admitAttempt(address, now);
  if (admitted !== true) {
    await refused("Sign-in refused: too many tries");
    return { ok: false, reason: "too-many", retryInMinutes: admitted.retryInMinutes };
  }

  let answer: { twoFactorRedirect?: boolean; token?: string };
  let marker: string;
  try {
    // A trusted device is spared the code for a fixed time after the account last gave one, and not a day longer,
    // however often it signs in meanwhile: the library would renew its trust at every sign-in, so past that time the
    // mark is simply not shown to it, and the code is asked. Giving the code starts the time again.
    const [proved] = options.cookie
      ? await db.select({ at: accountSecurity.SecondStepProvedAt }).from(user).innerJoin(accountSecurity, eq(accountSecurity.UserId, user.id)).where(eq(user.email, address))
      : [];
    const fresh = proved?.at != null && now.getTime() - proved.at.getTime() < TRUSTED_DEVICE_DAYS * 24 * 60 * MINUTE;
    const trusting = options.cookie && fresh && (await latestSignInSettings()).trustedDevicesAllowed;
    const signedIn = await auth.api.signInEmail({ body: { email: address, password }, returnHeaders: true, ...(trusting ? { headers: new Headers({ cookie: options.cookie! }) } : {}) });
    answer = signedIn.response as typeof answer;
    marker = cookiesSet(signedIn.headers);
    options.given?.(marker);
  } catch {
    await refused("Sign-in refused: wrong password");
    return { ok: false, reason: "no-match" };
  }
  // The password was right. Whose it is, and what stands against the account.
  const [whose] = await db
    .select({ id: user.id, marked: user.twoFactorEnabled, status: member.MemberStatus, name: member.MemberFullName, role: member.OsmlsRole, locked: accountSecurity.LockedDown, setupPending: accountSecurity.SecondStepSetupPending })
    .from(user)
    .leftJoin(member, eq(member.OsmlsUserId, user.id))
    .leftJoin(accountSecurity, eq(accountSecurity.UserId, user.id))
    .where(eq(user.email, address));
  const userId = whose!.id;
  const endSession = async () => void (answer.token && (await db.delete(session).where(eq(session.token, answer.token))));

  // An account staff have locked down has no password, so it should not have got this far. If it has one all the
  // same (a link from before the lock-down, finished late), it opens nothing: any session just made is ended, and
  // the answer is the one a wrong password gets. The count of tries is left standing.
  if (whose!.locked) {
    await endSession();
    await recordAccountEvent(db, { userId, kind: "Sign-in refused: account locked down", from: options.from });
    return { ok: false, reason: "no-match" };
  }
  // Staff reset this account's second step, and a new one has not been set up. Its password alone opens nothing:
  // only together with the link staff sent (signInWithSetUpLink, src/lib/second-step.ts). Answered as a wrong password.
  if (whose!.setupPending && !answer.twoFactorRedirect) {
    await endSession();
    await recordAccountEvent(db, { userId, kind: "Sign-in refused: second step not set up", from: options.from });
    return { ok: false, reason: "no-match" };
  }
  // A suspended member's password still works, and they are then refused everything (src/lib/session.ts). They are
  // told so here, having proved who they are, and not sent back to an empty form.
  if (whose!.status !== "Active") {
    if (!answer.twoFactorRedirect) await forgetAttempts(address);
    await recordAccountEvent(db, { userId, kind: "Sign-in refused: access suspended", from: options.from });
    return { ok: false, reason: "no-access" };
  }
  // Only now, with the password in hand, can it be held against today's rules: what is stored cannot be read back.
  // One accepted under older rules still signs its owner in, as far as choosing another (src/lib/session.ts).
  const mustChangePassword = passwordProblem(password, { email: address, name: whose!.name }) !== null;
  await db
    .insert(accountSecurity)
    .values({ UserId: userId, PasswordChangeRequired: mustChangePassword })
    .onConflictDoUpdate({ target: accountSecurity.UserId, set: { PasswordChangeRequired: mustChangePassword, ModificationTimestamp: new Date() } });
  // Half done: the count of tries stands, so that a right password does not wipe out wrong guesses made before it.
  if (answer.twoFactorRedirect) return { ok: false, reason: "second-step", marker };
  // Where this MLS asks a second step of this member, and the only one they have is a passkey, the password alone is
  // not enough: they sign in with the passkey, which is both steps at once. (With an authenticator as well, the
  // library has already asked for its code, above. With neither, they are let in only as far as setting one up:
  // src/lib/session.ts.) The password was right, so the count of tries starts again.
  if (whose!.role && secondStepAskedOf({ OsmlsRole: whose!.role }, await latestSignInSettings())) {
    const [authenticator] = await db.select({ proved: twoFactor.verified }).from(twoFactor).where(eq(twoFactor.userId, userId));
    const [held] = await db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)).limit(1);
    if (held && !(whose!.marked && authenticator?.proved)) {
      await endSession();
      await forgetAttempts(address);
      await recordAccountEvent(db, { userId, kind: "Sign-in refused: password alone is not enough", from: options.from });
      return { ok: false, reason: "use-passkey" };
    }
  }
  // Signed in: the count starts again.
  await forgetAttempts(address);
  // An account with a second step that was not asked for one: this browser was trusted.
  await recordAccountEvent(db, { userId, kind: whose!.marked ? "Signed in on a trusted device" : "Signed in", from: options.from });
  return { ok: true, mustChangePassword };
}

/** The count for an address starts again: it signed in, or proved its password another way. */
export const forgetAttempts = (address: string) => db.delete(signInAttempt).where(eq(signInAttempt.Email, address));

/**
 * Counts one try at an address's password, wherever it is typed, and says whether it may be checked.
 * Each is counted before its password is checked, one at a time for an address, so that any number
 * arriving together are let through only up to the allowance.
 */
export async function admitAttempt(address: string, now = new Date()): Promise<true | { retryInMinutes: number }> {
  return db.transaction(async (tx) => {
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
}
