"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { addDraftPhoto, deleteDraft, orderDraftPhotos, publishDraft, removeDraftPhoto } from "@/lib/drafts";
import { ListingError } from "@/lib/listings";
import { keysFrom, ordersFrom } from "@/lib/photo-orders";
import { withOneSettingsVersion } from "@/lib/market-time";
import { getCurrentMember } from "@/lib/session";
import type { FormState } from "./actions";

/** Does one thing to a draft for whoever is signed in. Refused or not, the page is then shown the draft as it is. */
async function change(work: (actor: NonNullable<Awaited<ReturnType<typeof getCurrentMember>>>) => Promise<unknown>): Promise<FormState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/sign-in");
  revalidatePath("/drafts", "layout");
  try {
    await work(actor);
  } catch (err) {
    if (err instanceof ListingError) return { message: err.message };
    throw err;
  }
  return { ok: true };
}

export async function uploadDraftPhoto(draftKey: string, formData: FormData): Promise<FormState> {
  const file = formData.get("photo");
  return change(async (actor) => {
    if (!(file instanceof File)) throw new ListingError("Choose a photo to upload.");
    await addDraftPhoto(actor, String(draftKey), new Uint8Array(await file.arrayBuffer()), String(formData.get("key") ?? ""), formData.get("started") === "yes");
  });
}

export async function saveDraftPhotoOrder(draftKey: string, photoKeys: string[], was: string[][]): Promise<FormState> {
  return change((actor) => orderDraftPhotos(actor, String(draftKey), keysFrom(photoKeys), ordersFrom(was)));
}

export async function deleteDraftPhoto(draftKey: string, photoKey: string): Promise<FormState> {
  return change((actor) => removeDraftPhoto(actor, String(draftKey), String(photoKey)));
}

export async function deleteDraftAction(draftKey: string): Promise<FormState> {
  return change((actor) => deleteDraft(actor, String(draftKey)));
}

/** Answers with the listing, and does not go to it: if the reply is lost the page is still there to ask again. */
export async function publishDraftAction(draftKey: string, seal: string, status: string): Promise<FormState & { listingKey?: string }> {
  let listingKey: string | undefined;
  const result = await change(async (actor) => {
    ({ listingKey } = await withOneSettingsVersion(() => publishDraft(actor, String(draftKey), String(seal), String(status))));
  });
  if (listingKey) revalidatePath("/", "layout");
  return { ...result, listingKey };
}
