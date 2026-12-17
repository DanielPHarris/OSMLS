import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, type Tx } from "../db";
import { draftPhoto, listingDraft, type Member } from "../db/schema";
import { DRAFT_BUILT_IN, notFor, questionsFor } from "./entry-form";
import { listFieldDefinitions } from "./field-definitions";
import type { FieldDefinition } from "./listing-fields";
import { parseListingInput } from "./listing-input";
import { ListingError, actingNow, checkedAnswers, isKey, photoNotAdded, storePhoto, type Actor } from "./listings";
import { MAX_PHOTOS_PER_LISTING } from "./rules/local";
import { isOwnKey } from "./validation";

/*
 * Private drafts: a listing an agent has begun and not published.
 *
 * A draft belongs to the agent who started it and no one else can see it, MLS
 * staff included. To anyone else it does not exist: they are told what they
 * would be told about a key that was never used.
 *
 * What was typed is kept as it was typed, right or wrong, and what is wrong with
 * it is worked out when it is read, by the same rules as a new listing. So a
 * draft is never refused for what it says, and it answers to the rules of the
 * day however long it waits.
 */

export class DraftNotFound extends ListingError {
  constructor() {
    super("This draft is not here. It may have been deleted.");
  }
}

/** Longer than any answer the form takes. It limits what is stored, not what is valid. */
const MAX_ANSWER_LENGTH = 20_000;

type DraftAnswers = Record<string, string>;
type Draft = typeof listingDraft.$inferSelect;

const isDrafter = (actor: Pick<Actor, "OsmlsRole" | "MemberStatus">) => actor.OsmlsRole === "agent" && actor.MemberStatus === "Active";
const owned = (actor: Pick<Actor, "MemberKey">, draftKey: string) => and(eq(listingDraft.DraftKey, draftKey), eq(listingDraft.MemberKey, actor.MemberKey));

// ---- What a draft still needs ----

/** A question to go back to: not answered yet (no message), or answered in a way that cannot be published. */
export type Problem = { name: string; label: string; message: string | null };
/** `setAside` and `retired` name answers the draft keeps and a listing made from it would not have: not asked of this property type, and no longer asked at all. */
export type DraftState = { answers: DraftAnswers; problems: Problem[]; setAside: string[]; retired: string[] };

// Stands in for each required answer that is missing or wrong, so that the rules between answers are checked all the same.
const STAND_IN: DraftAnswers = {
  PropertyType: "Land", ListPrice: "1", ListingContractDate: "2000-01-01", StreetNumber: "1", StreetName: "-", City: "-", StateOrProvince: "AA", PostalCode: "00000",
};

/** What a draft says, and what it needs before it could be published, by the rules a new listing is held to. */
export function draftState(definitions: readonly FieldDefinition[], answers: DraftAnswers): DraftState {
  const type = answers.PropertyType ?? "";
  const asked = questionsFor(definitions, type, true);
  const given = Object.fromEntries(asked.filter((q) => isOwnKey(answers, q.name)).map((q) => [q.name, answers[q.name]]));

  const errors: Record<string, string> = {};
  const note = (found: Record<string, string>) => {
    for (const [name, message] of Object.entries(found)) errors[name] ??= message;
  };
  const check = (from: DraftAnswers) => {
    const parsed = parseListingInput({ ...from, StandardStatus: "Active" });
    if (!parsed.ok) note(parsed.errors);
    return parsed.ok;
  };
  if (!check(given)) check({ ...given, ...Object.fromEntries(Object.keys(errors).map((name) => [name, STAND_IN[name] ?? ""])) });
  note(checkedAnswers(definitions, type, given).errors);

  return {
    answers,
    problems: asked.flatMap(({ name, label, required }) =>
      isOwnKey(errors, name) ? [{ name, label, message: required && !isOwnKey(given, name) ? null : errors[name] }] : [],
    ),
    setAside: type === "" ? [] : notFor(definitions, type, (name) => isOwnKey(answers, name)),
    retired: definitions.filter((d) => d.retired && isOwnKey(answers, d.name)).map((d) => d.label),
  };
}

/** Where the property is, as far as the draft says. */
export function draftAddress(a: DraftAnswers): string | null {
  const street = [a.StreetNumber, a.StreetName].filter(Boolean).join(" ") + (a.UnitNumber ? ` #${a.UnitNumber}` : "");
  return [street, a.City, [a.StateOrProvince?.toUpperCase(), a.PostalCode].filter(Boolean).join(" ")].filter((part) => part?.trim()).join(", ") || null;
}

// ---- Reading ----

export async function getDraft(actor: Member, draftKey: string) {
  if (!isKey(draftKey) || !isDrafter(actor)) return null;
  const [draft] = await db.select().from(listingDraft).where(owned(actor, draftKey));
  if (!draft) return null;
  const photos = await db.select().from(draftPhoto).where(eq(draftPhoto.DraftKey, draftKey)).orderBy(asc(draftPhoto.Order));
  return { draft, photos, ...draftState(await listFieldDefinitions(), draft.Answers) };
}

/** An agent's own drafts, the last changed first. */
export async function listDrafts(actor: Member) {
  if (!isDrafter(actor)) return [];
  const drafts = await db.select().from(listingDraft).where(eq(listingDraft.MemberKey, actor.MemberKey)).orderBy(desc(listingDraft.ModificationTimestamp));
  if (drafts.length === 0) return [];
  const photos = await db
    .select({ DraftKey: draftPhoto.DraftKey, PhotoKey: draftPhoto.PhotoKey })
    .from(draftPhoto)
    .where(inArray(draftPhoto.DraftKey, drafts.map((d) => d.DraftKey)))
    .orderBy(asc(draftPhoto.Order));
  const definitions = await listFieldDefinitions();
  return drafts.map((draft) => {
    const its = photos.filter((p) => p.DraftKey === draft.DraftKey);
    return { draft, firstPhotoKey: its[0]?.PhotoKey ?? null, photoCount: its.length, left: draftState(definitions, draft.Answers).problems.length };
  });
}

/** A draft's photo, for the agent the draft belongs to and no one else. */
export async function getDraftPhoto(actor: Member, photoKey: string) {
  if (!isKey(photoKey) || !isDrafter(actor)) return null;
  const [row] = await db
    .select({ photo: draftPhoto })
    .from(draftPhoto)
    .innerJoin(listingDraft, eq(listingDraft.DraftKey, draftPhoto.DraftKey))
    .where(and(eq(draftPhoto.PhotoKey, photoKey), eq(listingDraft.MemberKey, actor.MemberKey)));
  return row?.photo ?? null;
}

// ---- Changing ----

/**
 * The draft, held until the transaction ends, so that changes to it take turns.
 * One the page has not saved yet is started here. `started` is what the page
 * knows: a draft it has seen that is no longer there was deleted, and is not
 * brought back by a save that was on its way.
 */
async function holdDraft(tx: Tx, actor: Actor, draftKey: string, started: boolean): Promise<Draft> {
  if (!isDrafter(actor)) throw new ListingError("Only agents can enter listings.");
  if (!isKey(draftKey)) throw new DraftNotFound();
  if (!started) await tx.insert(listingDraft).values({ DraftKey: draftKey, MemberKey: actor.MemberKey }).onConflictDoNothing();
  const [draft] = await tx.select().from(listingDraft).where(owned(actor, draftKey)).for("update");
  if (!draft) throw new DraftNotFound();
  return draft;
}

const changed = (tx: Tx, draftKey: string, set: { Answers?: DraftAnswers } = {}) =>
  tx.update(listingDraft).set({ ...set, Revision: sql`${listingDraft.Revision} + 1`, ModificationTimestamp: new Date() }).where(eq(listingDraft.DraftKey, draftKey));

/** One answer as a page wants it, and every value the page could have left there itself: what it last read, and what it has sent since. */
export type Change = { was: readonly string[]; now: string };

/**
 * Saves answers, each by itself. An answer that is no longer what the page
 * last knew was changed somewhere else since: it is left as it is and named in
 * `conflicts`, for the agent to choose. The others are saved.
 *
 * Sent again because the answer was lost, the same changes do nothing more.
 */
export async function saveDraft(actor: Actor, draftKey: string, changes: Readonly<Record<string, Change>>, started: boolean): Promise<DraftState & { conflicts: string[] }> {
  const definitions = await listFieldDefinitions();
  for (const [name, { now }] of Object.entries(changes)) {
    if (!DRAFT_BUILT_IN.has(name) && !definitions.some((d) => d.name === name)) throw new ListingError("That is not a question this form asks. Reload the page.");
    if (now.length > MAX_ANSWER_LENGTH) throw new ListingError("An answer is too long to save.");
  }
  return db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    const draft = await holdDraft(tx, actor, draftKey, started);
    const answers = { ...draft.Answers };
    const conflicts: string[] = [];
    let any = false;
    for (const [name, { was, now }] of Object.entries(changes)) {
      const wanted = now.trim() === "" ? "" : now;
      const current = isOwnKey(answers, name) ? answers[name] : "";
      if (current === wanted) continue;
      if (!was.some((w) => (w.trim() === "" ? "" : w) === current)) {
        conflicts.push(name);
        continue;
      }
      any = true;
      if (wanted === "") delete answers[name];
      else answers[name] = wanted;
    }
    if (any) await changed(tx, draftKey, { Answers: answers });
    return { ...draftState(definitions, answers), conflicts };
  });
}

export async function deleteDraft(actor: Actor, draftKey: string): Promise<void> {
  await db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    await holdDraft(tx, actor, draftKey, true);
    // Its photos go with it. Their files are left to the sweep in src/lib/backup.ts, as a listing's are.
    await tx.delete(listingDraft).where(eq(listingDraft.DraftKey, draftKey));
  });
}

// ---- Photos ----

const photosOf = (tx: Tx, draftKey: string) => tx.select().from(draftPhoto).where(eq(draftPhoto.DraftKey, draftKey)).orderBy(asc(draftPhoto.Order));

/** Adds a photo, starting the draft if it is the first thing in it. Sent twice under one key, it is added once. */
export async function addDraftPhoto(actor: Actor, draftKey: string, bytes: Uint8Array, photoKey: string, started: boolean) {
  return storePhoto(actor, photoKey, bytes, async (tx, actor, file) => {
    await holdDraft(tx, actor, draftKey, started);
    const [already] = await tx.select().from(draftPhoto).where(eq(draftPhoto.PhotoKey, photoKey));
    if (already) {
      if (already.DraftKey === draftKey) return already;
      throw photoNotAdded();
    }
    const existing = await photosOf(tx, draftKey);
    if (existing.length >= MAX_PHOTOS_PER_LISTING) throw new ListingError(`A listing can have at most ${MAX_PHOTOS_PER_LISTING} photos.`);
    const [created] = await tx.insert(draftPhoto).values({ PhotoKey: photoKey, DraftKey: draftKey, Order: (existing.at(-1)?.Order ?? 0) + 1, ...file }).returning();
    await changed(tx, draftKey);
    return created;
  });
}

export async function orderDraftPhotos(actor: Actor, draftKey: string, photoKeys: readonly string[]): Promise<void> {
  await db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    await holdDraft(tx, actor, draftKey, true);
    const photos = await photosOf(tx, draftKey);
    const known = new Set(photos.map((p) => p.PhotoKey));
    if (photoKeys.length !== photos.length || new Set(photoKeys).size !== photos.length || !photoKeys.every((k) => known.has(k)))
      throw new ListingError("The photos have changed on another page or device. Check the order.");
    if (photoKeys.every((k, i) => k === photos[i].PhotoKey)) return;
    for (const [i, key] of photoKeys.entries()) await tx.update(draftPhoto).set({ Order: i + 1, ModificationTimestamp: new Date() }).where(eq(draftPhoto.PhotoKey, key));
    await changed(tx, draftKey);
  });
}

export async function removeDraftPhoto(actor: Actor, draftKey: string, photoKey: string): Promise<void> {
  if (!isKey(photoKey)) return;
  await db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    await holdDraft(tx, actor, draftKey, true);
    const gone = await tx.delete(draftPhoto).where(and(eq(draftPhoto.PhotoKey, photoKey), eq(draftPhoto.DraftKey, draftKey))).returning();
    // Already removed, by a click sent twice or on another device, is what was asked for.
    if (gone.length > 0) await changed(tx, draftKey);
  });
}
