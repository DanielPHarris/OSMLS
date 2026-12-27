"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { addDocument, removeDocument, replaceDocument, updateDocument } from "@/lib/documents";
import type { FieldErrors } from "@/lib/listing-input";
import { MULTI_VALUE_SEPARATOR } from "@/lib/lookups";
import { ListingError, addPhoto, correctOriginalListPrice, orderPhotos, removePhoto, updateListing } from "@/lib/listings";
import { keysFrom, ordersFrom } from "@/lib/photo-orders";
import { withOneSettingsVersion } from "@/lib/market-time";
import { sendForgottenPasswordLink } from "@/lib/members";
import { getCurrentMember } from "@/lib/session";
import { changeOwnPassword, sourceOf } from "@/lib/account";
import { completeSecondStep, confirmSecondStep, forgetOwnTrustedDevices, signInWithSetUpLink, startSecondStep, turnOffSecondStep, type SecondStepSetUp } from "@/lib/second-step";
import { signInWithPassword } from "@/lib/sign-in";

export type FormState = {
  /** True when the message reports success. */
  ok?: boolean;
  message?: string;
  errors?: FieldErrors;
  values?: Record<string, string>;
  /** Signed in, and not sent on: where the page is to go by its own hand (signInQuiet, finishSignInQuiet). */
  next?: string;
  /** The password was right, and this account signs in with a passkey: on a device that can, the page asks it for one there and then. */
  usePasskey?: boolean;
  /** Refused because what it was typed over has changed: the form goes back to what is there now. */
  startOver?: boolean;
  /** The password was right and the account has a second step: the sign-in form asks for it. */
  secondStep?: boolean;
  /** A new authenticator, begun: what the member needs to finish setting it up. Shown this once. */
  setUp?: SecondStepSetUp;
};

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const answer = await signInQuiet(formData);
  if (answer.next) redirect(answer.next);
  return answer;
}

/**
 * The same sign-in, answered and not sent on. The sign-in page uses it when the member ticked "Use my face or
 * fingerprint to sign in next time": the page then asks their device, from that same press, before it moves on.
 */
export async function signInQuiet(formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const asked = await headers();
  const result = await signInWithPassword(email, password, { from: sourceOf(asked), cookie: asked.get("cookie") });
  // The tick is carried to the second step, where the sign-in is finished.
  if (!result.ok && result.reason === "second-step") return { secondStep: true, values: { email, faster: formData.get("faster") === "yes" ? "yes" : "" } };
  if (!result.ok)
    return {
      message:
        result.reason === "too-many"
          ? `Too many sign-in attempts for this email address. Try again in ${result.retryInMinutes} ${result.retryInMinutes === 1 ? "minute" : "minutes"}.`
          : result.reason === "no-access"
            ? "Your access is suspended, so you cannot use the MLS. Contact MLS staff."
            : result.reason === "use-passkey"
              ? "This account signs in with your face or fingerprint, on a phone or computer where you set that up. If you no longer have one, ask MLS staff to reset your second step."
              : "That email and password do not match an account.",
      values: { email },
      usePasskey: result.reason === "use-passkey",
    };
  return { next: result.mustChangePassword ? "/account" : "/search" };
}

/** The second step of a sign-in: a code from the member's authenticator, or a recovery code. */
export async function finishSignIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const answer = await finishSignInQuiet(formData);
  if (answer.next) redirect(answer.next);
  return answer;
}

/** The same, answered and not sent on, for a member who ticked the face or fingerprint box (see signInQuiet). */
export async function finishSignInQuiet(formData: FormData): Promise<FormState> {
  // What was typed says which it is, whichever box it was typed in: a code from an authenticator is six digits, and a
  // recovery code never is. So a recovery code typed where the authenticator's code is asked for is still checked as one.
  const recovery = !/^\d{6}$/.test(String(formData.get("code") ?? "").replace(/\s+/g, ""));
  const result = await completeSecondStep(formData.get("code"), recovery ? "recovery" : "code", { trust: formData.get("trust") === "yes" });
  if (result.ok) return { next: result.mustChangePassword ? "/account" : "/search" };
  const minutes = result.reason === "too-many" ? result.retryInMinutes : 0;
  if (result.reason === "start-over") return { message: "That sign-in has run out, or had too many wrong codes. Sign in again from the start." };
  return {
    secondStep: true,
    values: { kind: recovery ? "recovery" : "code" },
    message:
      result.reason === "too-many"
        ? `Too many sign-in attempts for this account. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`
        : result.reason === "locked-for-a-while"
          ? "Too many wrong codes in a row. The second step is locked for 15 minutes; then sign in again."
          : result.reason === "no-access"
            ? "Your access is suspended, so you cannot use the MLS. Contact MLS staff."
            : recovery
              ? "That recovery code is not right, or has been used already. Enter another one that you have not used."
              : "That code is not right. Wait for the next one and try again.",
  };
}

/** A member begins setting up an authenticator, with their password. What comes back is shown once. */
export async function beginSecondStep(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    return { setUp: await startSecondStep(formData.get("password"), formData.get("proof")) };
  } catch (err) {
    if (err instanceof ListingError) return { message: err.message, errors: err.fieldErrors };
    throw err;
  }
}

/** A member proves their new authenticator with a code from it. */
export async function proveSecondStep(setUp: SecondStepSetUp, _prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await confirmSecondStep(formData.get("code"));
  } catch (err) {
    // What they were shown stays on the page: it cannot be fetched again.
    if (err instanceof ListingError) return { message: err.message, errors: err.fieldErrors, setUp };
    throw err;
  }
  // Turning it on begins a new session, so the page is asked for afresh (as after a password change).
  redirect("/account?changed=second-step");
}

/** A member has every device they trusted forgotten. */
export async function forgetDevices(): Promise<FormState> {
  await forgetOwnTrustedDevices();
  return { ok: true, message: "Forgotten. Every device will be asked for a code at its next sign-in." };
}

export async function endSecondStep(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await turnOffSecondStep(formData.get("password"), formData.get("code"));
  } catch (err) {
    if (err instanceof ListingError) return { message: err.message, errors: err.fieldErrors };
    throw err;
  }
  redirect("/account?changed=second-step-off");
}

/** After staff reset a second step: the link they sent, and the member's password, let the member in to set a new one up. */
export async function openWithSetUpLink(token: string, _prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await signInWithSetUpLink(token, formData.get("password"), { from: sourceOf(await headers()) });
  } catch (err) {
    if (err instanceof ListingError) return { message: err.message };
    throw err;
  }
  redirect("/account/second-step");
}

/** A member changes their own password. Everywhere else they were signed in is signed out. */
export async function changePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const next = formData.get("password");
  if (next !== formData.get("confirm")) return { message: "The two new passwords do not match.", errors: { confirm: "The two new passwords do not match." } };
  try {
    await changeOwnPassword(formData.get("current"), next);
  } catch (err) {
    if (err instanceof ListingError) return { message: err.message, errors: err.fieldErrors };
    throw err;
  }
  // The session this request came with has just been ended and a new one begun, so the page is asked for
  // afresh: drawn again within this request, it would find nobody signed in.
  redirect("/account?changed=password");
}

/** The answer is the same, and is given before anything is looked up, so it says nothing about whether there is an account. */
export async function forgotPassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") ?? "").trim();
  after(() => sendForgottenPasswordLink(email));
  return { ok: true, values: { email } };
}

export async function signOut() {
  await auth.api.signOut({ headers: await headers() });
  redirect("/sign-in");
}

// Fields where several boxes can be ticked; they travel as one joined string.
const MULTI_CHOICE_FIELDS = ["ShowingRequirements", "ShowingContactType", "LockBoxType"];

function textValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of formData) if (typeof value === "string") values[key] = value;
  for (const key of MULTI_CHOICE_FIELDS)
    values[key] = formData
      .getAll(key)
      .filter((v): v is string => typeof v === "string")
      .join(MULTI_VALUE_SEPARATOR);
  return values;
}

function failure(err: unknown, values?: Record<string, string>): FormState {
  if (err instanceof ListingError) return { message: err.message, errors: err.fieldErrors, values };
  throw err;
}

/** Saves changes to a listing. A new one begins as a draft: see draft-actions.ts. */
export async function saveListing(
  listingKey: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  const values = textValues(formData);
  let outcome: string;
  try {
    const result = await withOneSettingsVersion(() => updateListing(actor, listingKey, values, values.correctionReason));
    outcome = result.changedFields.length ? "saved" : "unchanged";
  } catch (err) {
    return failure(err, values);
  }
  revalidatePath("/", "layout");
  redirect(`/listings/${listingKey}?notice=${outcome}`);
}

/** Adds one photo. The page sends however many were chosen one at a time, so that each succeeds or fails by itself. */
export async function uploadPhoto(listingKey: string, formData: FormData): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  const file = formData.get("photo");
  try {
    if (!(file instanceof File)) throw new ListingError("Choose a photo to upload.");
    await addPhoto(actor, listingKey, new Uint8Array(await file.arrayBuffer()), String(formData.get("correctionReason") ?? ""), String(formData.get("key") ?? ""));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function savePhotoOrder(listingKey: string, mediaKeys: string[], was: string[][], correctionReason: string): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  // Refused or not, the page is shown the photos as they are now.
  revalidatePath("/", "layout");
  try {
    await orderPhotos(actor, String(listingKey), keysFrom(mediaKeys), ordersFrom(was), String(correctionReason ?? ""));
  } catch (err) {
    return failure(err);
  }
  return { ok: true, message: "Photo order saved." };
}

export async function deletePhoto(mediaKey: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  const reason = String(formData.get("correctionReason") ?? "");
  try {
    await removePhoto(actor, mediaKey, reason);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Photo removed." };
}

/** A staff correction of the price a listing was first entered at. */
export async function correctOriginalPrice(listingKey: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  try {
    await correctOriginalListPrice(actor, listingKey, formData.get("OriginalListPrice"), formData.get("correctionReason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Original list price corrected." };
}

// ---- Documents ----
// Each action checks who is asking on the server; what the page showed is irrelevant.

async function fileBytes(formData: FormData): Promise<Uint8Array> {
  const file = formData.get("file");
  if (!(file instanceof File)) throw new ListingError("Choose a file to upload.");
  return new Uint8Array(await file.arrayBuffer());
}

export async function uploadDocument(listingKey: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  const values = textValues(formData);
  try {
    await addDocument(
      actor,
      listingKey,
      { bytes: await fileBytes(formData), name: values.name, permission: values.permission },
      values.correctionReason,
    );
  } catch (err) {
    return failure(err, values);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: `${values.name?.trim() || "The document"} was added.` };
}

export async function replaceDocumentFile(mediaKey: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  try {
    await replaceDocument(actor, mediaKey, await fileBytes(formData), String(formData.get("correctionReason") ?? ""));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "File replaced." };
}

export async function saveDocumentDetails(mediaKey: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  const values = textValues(formData);
  let changed: boolean;
  try {
    ({ changed } = await updateDocument(
      actor,
      mediaKey,
      { name: values.name, permission: values.permission },
      values.correctionReason,
    ));
  } catch (err) {
    return failure(err, values);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: changed ? "Document updated." : "Nothing was changed." };
}

export async function deleteDocument(mediaKey: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  try {
    await removeDocument(actor, mediaKey, String(formData.get("correctionReason") ?? ""));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Document deleted." };
}
