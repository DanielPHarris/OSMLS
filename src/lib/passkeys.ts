import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db, type Tx } from "@/db";
import { accountSecurity, member, passkey, session, twoFactor, user } from "@/db/schema";
import { sourceOf } from "./account";
import { recordAccountEvent, type Source } from "./account-events";
import { auth } from "./auth";
import { ListingError } from "./listings";
import { PASSKEY_AFTER_SIGN_IN_SECONDS } from "./rules/local";
import { passwordIs, tryAtPassword, typed, WRONG_PASSWORD } from "./second-step";
import { getMemberSettingUp } from "./session";
import { admitAttempt, cookiesSet, forgetAttempts } from "./sign-in";
import { latestSignInSettings, secondStepAskedOf } from "./sign-in-settings";

/*
 * Signing in with a passkey: the member's face, fingerprint or device PIN, checked by their own
 * phone or computer.
 *
 * The sign-in library keeps the public keys and checks what a device sends. OSMLS does not expose
 * the library's own web addresses, so every use goes through here, where OSMLS's own rules are kept:
 *
 * - A passkey signs in on its own, and counts as the second step where one is asked. That rests on
 *   the device having checked the person, which the library requires of every answer (src/lib/auth.ts).
 * - The password goes on working beside it, exactly as before, with one exception: where this MLS
 *   asks a second step of a member whose only one is a passkey, their password alone opens nothing
 *   (src/lib/sign-in.ts).
 * - What stands against an account is asked after a passkey as after a password: locked down, reset
 *   by staff and waiting, or suspended. Every sign-in and refusal is in the account's record.
 * - Setting one up needs nothing more straight after a sign-in in full. Later, it needs the password
 *   again, and the account's second step where it has one. Removing one is held to the same.
 *
 * The page never asks a device for anything by itself, only when the member presses something
 * (src/components/passkey.tsx says why).
 */

type Options = Record<string, unknown>;
/** `given` is told what the browser was given back, for whoever stands in for a browser: the library keeps what it asked a device under a mark given to that browser alone. */
type Given = { given?: (cookies: string) => void };

/** A member's passkeys, oldest first. */
export const passkeysOf = (userId: string, on: Tx | typeof db = db) =>
  on.select({ id: passkey.id, createdAt: passkey.createdAt, synced: passkey.backedUp }).from(passkey).where(eq(passkey.userId, userId)).orderBy(passkey.createdAt);

export const removePasskeysOf = (on: Tx | typeof db, userId: string) => on.delete(passkey).where(eq(passkey.userId, userId)).returning({ id: passkey.id });

/** What a device is asked at sign-in. Anyone may ask: it names no account and says nothing about any. */
export async function passkeySignInOptions(options: Given = {}): Promise<Options> {
  const made = await auth.api.generatePasskeyAuthenticationOptions({ headers: await headers(), returnHeaders: true });
  options.given?.(cookiesSet(made.headers));
  return made.response as unknown as Options;
}

export type PasskeySignInResult = { ok: true; mustChangePassword: boolean } | { ok: false; reason: "no-match" | "no-access" } | { ok: false; reason: "too-many"; retryInMinutes: number };

/**
 * Signs a member in with what their device answered. The same things are asked as after a right
 * password (src/lib/sign-in.ts), and tries are counted with tries at the password, for the account
 * the passkey belongs to: a device's answer cannot be guessed, but one that keeps being refused is
 * something for the record and for the limit all the same.
 *
 * With nothing typed, whichever passkey the member's device gives is the account signed in to:
 * the device shows whose it is, and where it holds several, asks which.
 */
export async function signInWithPasskey(response: unknown, options: { from?: Source; expected?: string } & Given = {}): Promise<PasskeySignInResult> {
  const asked = await headers();
  const from = options.from ?? sourceOf(asked);
  const credential = typeof (response as { id?: unknown })?.id === "string" ? (response as { id: string }).id : "";
  const [whose] = credential
    ? await db.select({ id: user.id, email: user.email }).from(passkey).innerJoin(user, eq(user.id, passkey.userId)).where(eq(passkey.credentialID, credential))
    : [];
  // Not a passkey of this installation: removed since, or made for another. Nothing is kept of it.
  if (!whose) return { ok: false, reason: "no-match" };
  const address = whose.email.toLowerCase();
  // `expected`: the address a member has just typed, with its password, on the sign-in page. A device may hold
  // passkeys for several accounts, and the one it offers, or the one picked, may be somebody else's. Whoever gave
  // one member's address and password is not then signed in as another. Nothing is wrong with the other account,
  // and nothing is recorded against it.
  if (options.expected !== undefined && options.expected.trim().toLowerCase() !== address) return { ok: false, reason: "no-match" };
  const admitted = await admitAttempt(address);
  if (admitted !== true) {
    await recordAccountEvent(db, { userId: whose.id, kind: "Sign-in refused: too many tries", from });
    return { ok: false, reason: "too-many", retryInMinutes: admitted.retryInMinutes };
  }
  let made: { token: string };
  try {
    const done = await auth.api.verifyPasskeyAuthentication({ body: { response: response as never }, headers: asked, returnHeaders: true });
    made = (done.response as { session: { token: string } }).session;
    options.given?.(cookiesSet(done.headers));
    // Whatever session this browser came with is ended: it has just been replaced.
    const before = await auth.api.getSession({ headers: asked }).catch(() => null);
    if (before && before.session.token !== made.token && before.user.id === whose.id) await db.delete(session).where(eq(session.token, before.session.token));
  } catch {
    await recordAccountEvent(db, { userId: whose.id, kind: "Sign-in refused: face or fingerprint not accepted", from });
    return { ok: false, reason: "no-match" };
  }
  const [now] = await db
    .select({ status: member.MemberStatus, locked: accountSecurity.LockedDown, pending: accountSecurity.SecondStepSetupPending, mustChangePassword: accountSecurity.PasswordChangeRequired })
    .from(user)
    .leftJoin(member, eq(member.OsmlsUserId, user.id))
    .leftJoin(accountSecurity, eq(accountSecurity.UserId, user.id))
    .where(eq(user.id, whose.id));
  const endSession = () => db.delete(session).where(eq(session.token, made.token));
  // Locking an account down removes its passkeys, and so does a reset by staff, so neither should get this far. If
  // one has all the same, it opens nothing, and is answered as a passkey that was not accepted.
  if (now?.locked) {
    await endSession();
    await recordAccountEvent(db, { userId: whose.id, kind: "Sign-in refused: account locked down", from });
    return { ok: false, reason: "no-match" };
  }
  if (now?.pending) {
    await endSession();
    await recordAccountEvent(db, { userId: whose.id, kind: "Sign-in refused: second step not set up", from });
    return { ok: false, reason: "no-match" };
  }
  await forgetAttempts(address);
  if (now?.status !== "Active") {
    await recordAccountEvent(db, { userId: whose.id, kind: "Sign-in refused: access suspended", from });
    return { ok: false, reason: "no-access" };
  }
  await recordAccountEvent(db, { userId: whose.id, kind: "Signed in with face or fingerprint", from });
  // A password that no longer meets the rules is found out only when it is typed. One already found out still has to be replaced.
  return { ok: true, mustChangePassword: now.mustChangePassword === true };
}

/** What is asked before an account's passkeys are changed, said so that the page can ask for it. */
export class PasskeyProofNeeded extends ListingError {
  constructor(
    readonly needs: "password" | "password-and-code" | "passkey",
    message: string,
    fieldErrors?: Record<string, string>,
  ) {
    super(message, fieldErrors);
  }
}

/**
 * Whether this session may change the account's passkeys, and if not, what it must give first.
 *
 * - Straight after signing in in full, nothing more: that is the tick on the sign-in page, and the
 *   page a member is sent to when this MLS asks a second step of them and they have none.
 * - Otherwise their password again, and besides it a current code from their authenticator, or a recovery code,
 *   where they have one: an open session and a password are not enough to change how such an account is protected.
 * - Where this MLS asks a second step of them and a passkey is the only one they have, a password is not what
 *   proves them: they sign in again with a passkey, there and then, which is the first case.
 */
async function mayChangePasskeys(proof: { password?: unknown; code?: unknown }): Promise<{ userId: string; email: string }> {
  const { current, hasSecondStep } = await getMemberSettingUp();
  const asked = await headers();
  const here = await auth.api.getSession({ headers: asked });
  if (!here) throw new ListingError("Sign in again.");
  const userId = current.OsmlsUserId;
  const whose = { userId, email: current.MemberEmail };
  const justSignedIn = Date.now() - new Date(here.session.createdAt).getTime() < PASSKEY_AFTER_SIGN_IN_SECONDS * 1000;
  if (justSignedIn) return whose;

  const held = await passkeysOf(userId);
  if (!hasSecondStep && held.length > 0 && secondStepAskedOf(current, await latestSignInSettings())) throw new PasskeyProofNeeded("passkey", "Use your face or fingerprint to confirm it is you.");
  const needs = hasSecondStep ? "password-and-code" : "password";
  if (typeof proof.password !== "string" || !proof.password) throw new PasskeyProofNeeded(needs, "Type your password to carry on.", { password: "Type your password." });
  const address = await tryAtPassword(userId);
  if (!(await passwordIs(userId, proof.password))) throw new PasskeyProofNeeded(needs, WRONG_PASSWORD, { password: WRONG_PASSWORD });
  if (hasSecondStep) {
    const given = typed(proof.code);
    if (!given) throw new PasskeyProofNeeded(needs, "Give a current code from your authenticator app, or one of your recovery codes.", { code: "Give a code." });
    try {
      // Six digits is a code from the app; anything else is taken as a recovery code, and is spent by this.
      if (/^\d{6}$/.test(given)) await auth.api.verifyTOTP({ body: { code: given }, headers: asked });
      else await auth.api.verifyBackupCode({ body: { code: given }, headers: asked });
    } catch {
      throw new PasskeyProofNeeded(needs, "That code is not right. Give a current code from your authenticator, or a recovery code you have not used.", { code: "That code is not right." });
    }
  }
  await forgetAttempts(address);
  return whose;
}

/**
 * Begins setting a passkey up on the device in hand: what that device is to be asked. Only a face,
 * fingerprint or PIN of the device's own is asked for, not a key plugged in or another phone.
 */
export async function startPasskeySetUp(proof: { password?: unknown; code?: unknown } = {}, options: Given = {}): Promise<Options> {
  await mayChangePasskeys(proof);
  const made = await auth.api.generatePasskeyRegistrationOptions({ headers: await headers(), query: { authenticatorAttachment: "platform" }, returnHeaders: true });
  options.given?.(cookiesSet(made.headers));
  return made.response as unknown as Options;
}

/**
 * Finishes it with the device's answer. There is something to finish only for a session that began
 * it, a few minutes before: the library keeps what it asked under a mark given to that browser alone.
 * Where the account was waiting for a second step after a reset by staff, this is that second step.
 */
export async function finishPasskeySetUp(response: unknown): Promise<void> {
  const { current } = await getMemberSettingUp();
  const asked = await headers();
  try {
    await auth.api.verifyPasskeyRegistration({ headers: asked, body: { response: response as never } });
  } catch {
    throw new ListingError("That did not work. Try again.");
  }
  await db
    .update(accountSecurity)
    .set({ SecondStepSetupPending: false, SecondStepSetupLink: null, SecondStepSetupLinkExpires: null, ModificationTimestamp: new Date() })
    .where(and(eq(accountSecurity.UserId, current.OsmlsUserId), eq(accountSecurity.SecondStepSetupPending, true)));
  await recordAccountEvent(db, { userId: current.OsmlsUserId, kind: "Face or fingerprint sign-in set up", from: sourceOf(asked) });
}

/** Removes one of the member's own passkeys. It stops working at once; their device may go on listing it. */
export async function removeOwnPasskey(id: unknown, proof: { password?: unknown; code?: unknown } = {}): Promise<void> {
  const whose = await mayChangePasskeys(proof);
  if (typeof id !== "string") throw new ListingError("Not found.");
  const gone = await db.delete(passkey).where(and(eq(passkey.id, id), eq(passkey.userId, whose.userId))).returning({ id: passkey.id });
  if (gone.length === 0) throw new ListingError("Not found.");
  await recordAccountEvent(db, { userId: whose.userId, kind: "Face or fingerprint sign-in removed", from: sourceOf(await headers()) });
}

/** Whether an account has an authenticator proved and working: the library's mark, and a secret that was proved. */
export async function hasAuthenticator(userId: string, on: Tx | typeof db = db): Promise<boolean> {
  const [row] = await on.select({ marked: user.twoFactorEnabled, proved: twoFactor.verified }).from(user).leftJoin(twoFactor, eq(twoFactor.userId, user.id)).where(eq(user.id, userId));
  return row?.marked === true && row.proved === true;
}
