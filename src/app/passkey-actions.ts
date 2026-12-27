"use server";

import { revalidatePath } from "next/cache";
import { ListingError } from "@/lib/listings";
import { finishPasskeySetUp, PasskeyProofNeeded, passkeySignInOptions, removeOwnPasskey, signInWithPasskey, startPasskeySetUp } from "@/lib/passkeys";

/*
 * Face or fingerprint sign-in, as the pages ask for it. The sign-in library's own web addresses are not
 * exposed: a device's questions and answers pass through here, to src/lib/passkeys.ts, where the rules are.
 */

export type PasskeyAnswer<T = null> =
  | { ok: true; value: T }
  /** `needs`: what must be given before the account's passkeys may be changed, so that the page can ask for it. */
  | { ok: false; message: string; needs?: "password" | "password-and-code" | "passkey"; errors?: Record<string, string> };

const refusal = (err: unknown): PasskeyAnswer<never> => {
  if (err instanceof PasskeyProofNeeded) return { ok: false, message: err.message, needs: err.needs, errors: err.fieldErrors };
  if (err instanceof ListingError) return { ok: false, message: err.message };
  throw err;
};

/** What the device is asked at sign-in. */
export async function passkeySignInBegin(): Promise<PasskeyAnswer<Record<string, unknown>>> {
  return { ok: true, value: await passkeySignInOptions() };
}

/** Signs in with the device's answer. `value` is where to go. `expected`: the address just typed with its password, where one was (signInWithPasskey). */
export async function passkeySignInFinish(response: unknown, expected?: string): Promise<PasskeyAnswer<string>> {
  const result = await signInWithPasskey(response, typeof expected === "string" ? { expected } : {});
  if (result.ok) return { ok: true, value: result.mustChangePassword ? "/account" : "/search" };
  return {
    ok: false,
    message:
      result.reason === "too-many"
        ? `Too many sign-in attempts for this account. Try again in ${result.retryInMinutes} ${result.retryInMinutes === 1 ? "minute" : "minutes"}.`
        : result.reason === "no-access"
          ? "Your access is suspended, so you cannot use the MLS. Contact MLS staff."
          : "That did not sign you in. Sign in with your password.",
  };
}

/** Begins setting it up on the device in hand: what that device is to be asked. */
export async function passkeySetUpBegin(proof: { password?: string; code?: string } = {}): Promise<PasskeyAnswer<Record<string, unknown>>> {
  try {
    return { ok: true, value: await startPasskeySetUp(proof) };
  } catch (err) {
    return refusal(err);
  }
}

export async function passkeySetUpFinish(response: unknown): Promise<PasskeyAnswer> {
  try {
    await finishPasskeySetUp(response);
  } catch (err) {
    return refusal(err);
  }
  revalidatePath("/account");
  return { ok: true, value: null };
}

export async function passkeyRemove(id: string, proof: { password?: string; code?: string } = {}): Promise<PasskeyAnswer> {
  try {
    await removeOwnPasskey(id, proof);
  } catch (err) {
    return refusal(err);
  }
  revalidatePath("/account");
  return { ok: true, value: null };
}
