import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import encodeQR from "qr";
import { db } from "@/db";
import { account, accountSecurity, member, session, twoFactor, user } from "@/db/schema";
import { sourceOf } from "./account";
import { recordAccountEvent, type AccountEventKind, type Source } from "./account-events";
import { auth } from "./auth";
import { ListingError } from "./listings";
import { forgetTrustedDevices, setUpLinkIdentifier } from "./members";
import { latestSignInSettings, secondStepAskedOf } from "./sign-in-settings";
import { getMemberSettingUp, requireMember } from "./session";
import { admitAttempt, cookiesSet, forgetAttempts } from "./sign-in";

/*
 * The second step at sign-in: a code from an authenticator app, or one of the recovery
 * codes given when it was set up.
 *
 * The sign-in library keeps the secret and checks the codes. What is OSMLS's own, here:
 *
 * - Every code tried is counted with tries at the password, for the same address, by the
 *   same limit (src/lib/sign-in.ts). The library has two limits of its own besides: five
 *   wrong codes end a sign-in half done, and ten in a row lock the second step for 15
 *   minutes. All three stand.
 * - The count is started again only when a sign-in is finished, never by the password alone.
 * - An account is never open to its password alone while it is meant to have a second step.
 *   Replacing an authenticator leaves the library's own mark on the account in place
 *   throughout, so sign-in goes on asking for a code that only the new authenticator, once
 *   proved, can give. After staff reset one, the password works only with the link they
 *   sent, and only as far as setting a new one up.
 */

export type SecondStepResult =
  /** `cookies` is what the browser was given: its session, and its mark as a trusted device where it asked for one. */
  | { ok: true; mustChangePassword: boolean; cookies: string }
  | { ok: false; reason: "wrong-code" | "start-over" | "no-access" | "locked-for-a-while" }
  | { ok: false; reason: "too-many"; retryInMinutes: number };

const refusalOf = (error: unknown) => (error as { body?: { code?: string } }).body?.code ?? "";
export const typed = (code: unknown) => (typeof code === "string" ? code.replace(/\s+/g, "") : "");

/** Whose sign-in is half done, from the marker the browser was given after the right password. Null if there is none, or it has run out. */
async function halfSignedIn(asked: Headers): Promise<{ id: string; email: string } | null> {
  const marker = (asked.get("cookie") ?? "").split(/;\s*/).find((cookie) => cookie.split("=")[0]!.endsWith("better-auth.two_factor"));
  if (!marker) return null;
  // The marker is "name.signature". A made-up one finds nothing, and the library checks the signature when it is used.
  const identifier = decodeURIComponent(marker.slice(marker.indexOf("=") + 1)).split(".")[0]!;
  const held = await (await auth.$context).internalAdapter.findVerificationValue(identifier);
  if (!held || held.expiresAt < new Date()) return null;
  const [whose] = await db.select({ id: user.id, email: user.email }).from(user).where(eq(user.id, held.value));
  return whose ?? null;
}

/**
 * Finishes a sign-in with a code from the member's authenticator, or with a recovery code. There
 * is a sign-in to finish only after the right password, so neither is any use without it.
 */
export async function completeSecondStep(code: unknown, kind: "code" | "recovery", options: { marker?: string; now?: Date; from?: Source; trust?: boolean } = {}): Promise<SecondStepResult> {
  const asked = options.marker ? new Headers({ cookie: options.marker }) : await headers();
  const from = options.from ?? (options.marker ? undefined : sourceOf(asked));
  const whose = await halfSignedIn(asked);
  if (!whose) return { ok: false, reason: "start-over" };
  const address = whose.email.toLowerCase();
  const note = (event: AccountEventKind) => recordAccountEvent(db, { userId: whose.id, kind: event, from });

  // A try at the code is a try at the account, counted with tries at its password.
  const admitted = await admitAttempt(address, options.now);
  if (admitted !== true) {
    await note("Sign-in refused: too many tries");
    return { ok: false, reason: "too-many", retryInMinutes: admitted.retryInMinutes };
  }
  // "Trust this device", where the member ticked it and this MLS allows it: the browser is given a mark, kept by the
  // library, that lets it sign in here without a code until 30 days after the account last gave one.
  const trustDevice = options.trust === true && (await latestSignInSettings()).trustedDevicesAllowed;
  let token: string;
  let cookies: string;
  try {
    const body = { code: typed(code), trustDevice };
    const done = kind === "code" ? await auth.api.verifyTOTP({ body, headers: asked, returnHeaders: true }) : await auth.api.verifyBackupCode({ body, headers: asked, returnHeaders: true });
    token = (done.response as { token: string }).token;
    cookies = cookiesSet(done.headers);
  } catch (error) {
    const why = refusalOf(error);
    if (why === "ACCOUNT_TEMPORARILY_LOCKED") {
      await note("Sign-in refused: second step locked for a while");
      return { ok: false, reason: "locked-for-a-while" };
    }
    await note("Sign-in refused: wrong code");
    // The library ends a half-done sign-in after five wrong codes: the password is asked for again.
    return { ok: false, reason: why === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" || why === "INVALID_TWO_FACTOR_COOKIE" ? "start-over" : "wrong-code" };
  }

  // Signed in, by the library's lights. What stands against the account is asked again now, as it was at the password.
  const [now] = await db
    .select({ status: member.MemberStatus, locked: accountSecurity.LockedDown, mustChangePassword: accountSecurity.PasswordChangeRequired })
    .from(user)
    .leftJoin(member, eq(member.OsmlsUserId, user.id))
    .leftJoin(accountSecurity, eq(accountSecurity.UserId, user.id))
    .where(eq(user.id, whose.id));
  if (now?.locked) {
    await db.delete(session).where(eq(session.token, token));
    await note("Sign-in refused: account locked down");
    return { ok: false, reason: "start-over" };
  }
  // Finished: the count starts again, and so does the time a trusted device may go without a code.
  await forgetAttempts(address);
  await proved(whose.id);
  if (now?.status !== "Active") {
    await note("Sign-in refused: access suspended");
    return { ok: false, reason: "no-access" };
  }
  await note(kind === "recovery" ? "Signed in with a recovery code" : "Signed in");
  return { ok: true, mustChangePassword: now.mustChangePassword === true, cookies };
}

/** Notes that an account has just given a code: the time a trusted device may go without one runs from now (src/lib/sign-in.ts). */
export const proved = (userId: string) =>
  db
    .insert(accountSecurity)
    .values({ UserId: userId, SecondStepProvedAt: new Date() })
    .onConflictDoUpdate({ target: accountSecurity.UserId, set: { SecondStepProvedAt: new Date(), ModificationTimestamp: new Date() } });

/** Whether this password is the account's, asked of the stored hash and not by signing in. */
export async function passwordIs(userId: string, password: string): Promise<boolean> {
  const [held] = await db.select({ hash: account.password }).from(account).where(and(eq(account.userId, userId), eq(account.providerId, "credential")));
  return held?.hash ? (await auth.$context).password.verify({ hash: held.hash, password }) : false;
}

export const WRONG_PASSWORD = "That is not your password.";

/** Counts a try at the signed-in member's password, and refuses when there have been too many. Returns the address tries are counted for. */
export async function tryAtPassword(userId: string): Promise<string> {
  const [mine] = await db.select({ email: user.email }).from(user).where(eq(user.id, userId));
  const address = mine!.email.toLowerCase();
  const admitted = await admitAttempt(address);
  if (admitted !== true) throw new ListingError(`Too many tries. Try again in ${admitted.retryInMinutes} ${admitted.retryInMinutes === 1 ? "minute" : "minutes"}.`);
  return address;
}

/**
 * What a member needs to finish setting up, shown once. `qr` is the same address as `uri`, drawn as a
 * picture for an authenticator app to scan. It holds the authenticator's secret: it is drawn here, on
 * this installation, sent only in answer to the member's own request, and written nowhere.
 */
export type SecondStepSetUp = { uri: string; qr: string; key: string; recoveryCodes: string[]; replacing: boolean };

const NEEDS_PROOF = "To replace your authenticator, give a current code from it, or one of your recovery codes. If you have neither, ask MLS staff to reset your second step.";

/**
 * Begins setting up an authenticator: for a member who has none, or to replace the one they have.
 *
 * It asks for their password. To replace one that is set up and working it asks, besides, for a
 * current code from it or one of its recovery codes: an open session and a password are not enough
 * to change how an account is protected. Someone with neither goes to MLS staff (resetSecondStep,
 * src/lib/members.ts).
 *
 * Replacing cancels the old authenticator and every old recovery code at this moment, not when the
 * new one is proved, so there is never an old one working beside a new. Until the new one is
 * proved, sign-in asks for a code nothing can give: the member finishes here, in the session they
 * are in, or asks MLS staff to reset it.
 */
export async function startSecondStep(password: unknown, proof?: unknown): Promise<SecondStepSetUp> {
  const { current, hasSecondStep } = await getMemberSettingUp();
  if (typeof password !== "string" || !password) throw new ListingError("Type your password.", { password: "Type your password." });
  const asked = await headers();
  const address = await tryAtPassword(current.OsmlsUserId);
  // Before anything is cancelled.
  if (!(await passwordIs(current.OsmlsUserId, password))) throw new ListingError(WRONG_PASSWORD, { password: WRONG_PASSWORD });
  if (hasSecondStep) {
    const given = typed(proof);
    if (!given) throw new ListingError(NEEDS_PROOF, { proof: "Give a code." });
    try {
      // Six digits is a code from the app; anything else is taken as a recovery code, and is spent by this.
      if (/^\d{6}$/.test(given)) await auth.api.verifyTOTP({ body: { code: given }, headers: asked });
      else await auth.api.verifyBackupCode({ body: { code: given }, headers: asked });
    } catch {
      throw new ListingError("That code is not right. Give a current code from your authenticator, or a recovery code you have not used.", { proof: "That code is not right." });
    }
  }
  await forgetAttempts(address);
  const cancelled = await db.update(twoFactor).set({ verified: false }).where(eq(twoFactor.userId, current.OsmlsUserId)).returning({ id: twoFactor.id });
  // A device trusted on the strength of the old authenticator is trusted no longer.
  if (cancelled.length > 0) await forgetTrustedDevices(db, current.OsmlsUserId);
  const made = await auth.api.enableTwoFactor({ body: { password }, headers: asked });
  if (made.method !== "totp") throw new Error("The sign-in library did not set up an authenticator.");
  return { uri: made.totpURI, qr: encodeQR(made.totpURI, "svg"), key: new URL(made.totpURI).searchParams.get("secret")!, recoveryCodes: made.backupCodes, replacing: cancelled.length > 0 };
}

/** Proves the new authenticator with a code from it, which is what turns the second step on. */
export async function confirmSecondStep(code: unknown): Promise<void> {
  const { current } = await getMemberSettingUp();
  const asked = await headers();
  const address = await tryAtPassword(current.OsmlsUserId);
  const [before] = await db.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, current.OsmlsUserId));
  try {
    await auth.api.verifyTOTP({ body: { code: typed(code) }, headers: asked });
  } catch {
    throw new ListingError("That code is not right. Check the time on your phone, wait for the next code, and try again.", { code: "That code is not right." });
  }
  await forgetAttempts(address);
  await proved(current.OsmlsUserId);
  await db
    .update(accountSecurity)
    .set({ SecondStepSetupPending: false, SecondStepSetupLink: null, SecondStepSetupLinkExpires: null, ModificationTimestamp: new Date() })
    .where(eq(accountSecurity.UserId, current.OsmlsUserId));
  await recordAccountEvent(db, { userId: current.OsmlsUserId, kind: before?.on ? "Authenticator replaced" : "Second step turned on", from: sourceOf(asked) });
}

/** A member has every device they trusted forgotten: each is asked for a code again at its next sign-in. */
export async function forgetOwnTrustedDevices(): Promise<void> {
  const current = await requireMember();
  await forgetTrustedDevices(db, current.OsmlsUserId);
  await recordAccountEvent(db, { userId: current.OsmlsUserId, kind: "Trusted devices forgotten", from: sourceOf(await headers()) });
}

/** Turns the second step off, with the member's password and a current code. Not where this MLS asks it of them. */
export async function turnOffSecondStep(password: unknown, code: unknown): Promise<void> {
  const current = await requireMember();
  if (secondStepAskedOf(current, await latestSignInSettings())) throw new ListingError("This MLS requires a second step for your account, so it cannot be turned off.");
  if (typeof password !== "string" || !password) throw new ListingError("Type your password.", { password: "Type your password." });
  const asked = await headers();
  const address = await tryAtPassword(current.OsmlsUserId);
  if (!(await passwordIs(current.OsmlsUserId, password))) throw new ListingError(WRONG_PASSWORD, { password: WRONG_PASSWORD });
  try {
    await auth.api.verifyTOTP({ body: { code: typed(code) }, headers: asked });
  } catch {
    throw new ListingError("That code is not right.", { code: "That code is not right." });
  }
  await auth.api.disableTwoFactor({ body: { password }, headers: asked });
  await forgetAttempts(address);
  await recordAccountEvent(db, { userId: current.OsmlsUserId, kind: "Second step turned off", from: sourceOf(asked) });
}

const LINK_REFUSED = "This link and password do not open the account. The link may have been used, replaced or expired; ask MLS staff for another.";

/**
 * Signs a member in after staff reset their second step: with the link staff sent AND their
 * password, and only as far as setting a new authenticator up (src/lib/session.ts). The link alone
 * opens nothing, and neither does the password. The link is spent here; someone who does not then
 * finish setting up needs staff to send another.
 */
export async function signInWithSetUpLink(token: unknown, password: unknown, options: { from?: Source } = {}): Promise<{ marker: string }> {
  const refused = new ListingError(LINK_REFUSED);
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token) || typeof password !== "string" || !password) throw refused;
  const [held] = await db
    .select({ userId: accountSecurity.UserId, expires: accountSecurity.SecondStepSetupLinkExpires, email: user.email, status: member.MemberStatus, locked: accountSecurity.LockedDown })
    .from(accountSecurity)
    .innerJoin(user, eq(user.id, accountSecurity.UserId))
    .leftJoin(member, eq(member.OsmlsUserId, user.id))
    .where(and(eq(accountSecurity.SecondStepSetupLink, setUpLinkIdentifier(token)), eq(accountSecurity.SecondStepSetupPending, true)));
  if (!held || !held.expires || held.expires < new Date() || held.status !== "Active" || held.locked) throw refused;
  const address = held.email.toLowerCase();
  const admitted = await admitAttempt(address);
  if (admitted !== true) {
    await recordAccountEvent(db, { userId: held.userId, kind: "Sign-in refused: too many tries", from: options.from });
    throw new ListingError(`Too many tries. Try again in ${admitted.retryInMinutes} ${admitted.retryInMinutes === 1 ? "minute" : "minutes"}.`);
  }
  if (!(await passwordIs(held.userId, password))) {
    await recordAccountEvent(db, { userId: held.userId, kind: "Sign-in refused: wrong password", from: options.from });
    throw refused;
  }
  // Spent, and the library's mark lifted, in one step and only for this link: of two people using it at once, one is refused.
  const spent = await db.transaction(async (tx) => {
    const mine = await tx
      .update(accountSecurity)
      .set({ SecondStepSetupLink: null, SecondStepSetupLinkExpires: null, ModificationTimestamp: new Date() })
      .where(and(eq(accountSecurity.UserId, held.userId), eq(accountSecurity.SecondStepSetupLink, setUpLinkIdentifier(token)), eq(accountSecurity.SecondStepSetupPending, true)))
      .returning({ id: accountSecurity.UserId });
    if (mine.length === 0) return false;
    // With the mark lifted the library will sign this password in. OSMLS goes on refusing it everywhere else: the
    // account is still marked as waiting to be set up (src/lib/sign-in.ts), and its session opens only the set-up page.
    await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, held.userId));
    await tx.delete(twoFactor).where(eq(twoFactor.userId, held.userId));
    return true;
  });
  if (!spent) throw refused;
  const signedIn = await auth.api.signInEmail({ body: { email: address, password }, returnHeaders: true });
  await forgetAttempts(address);
  await recordAccountEvent(db, { userId: held.userId, kind: "Signed in with a set-up link", from: options.from });
  return { marker: cookiesSet(signedIn.headers) };
}
