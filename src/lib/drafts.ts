import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, type Tx } from "../db";
import { brokerage, draftPhoto, historyTransactional, listingDraft, media, member, office, type Member, type Property } from "../db/schema";
import { DRAFT_BUILT_IN, notFor, questionsFor } from "./entry-form";
import { listFieldDefinitions } from "./field-definitions";
import { fieldsFor, type Answers, type FieldDefinition } from "./listing-fields";
import { datesInFuture, parseListingInput, type ListingInput } from "./listing-input";
import { CONFIRM_SELLER_SIGNED, NOT_TAKEN_HERE, brokerageOnlyAllowed, ListingError, actingNow, canReorder, checkedAnswers, createListingIn, isKey, mlsDate, photoNotAdded, propertyTurnKeys, storePhoto, takePropertyTurns, validatedNewListing, type Actor } from "./listings";
import { MAX_PHOTOS_PER_LISTING } from "./rules/local";
import { INITIAL_STATUSES } from "./rules/status";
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

/** The draft is a listing now, and is changed there. */
export class DraftPublished extends ListingError {
  constructor(public listingKey: string) {
    super("This draft has been published. Change the listing instead.");
  }
}

/** What the agent reviewed is not what there is now. The screen says what differs. */
export class ReviewChanged extends ListingError {
  constructor() {
    super("Not published yet. This draft changed after you opened this page. Check the latest version, then publish again.");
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

// Stands in for an answer that is missing or wrong, so that the rest is read and the rules between answers are checked all the same.
const STAND_IN: DraftAnswers = {
  PropertyType: "Land", ListPrice: "1", ListingContractDate: "2000-01-01", ExpirationDate: "2999-12-31", StreetNumber: "1", StreetName: "-", City: "-", StateOrProvince: "AA", PostalCode: "00000",
  BedroomsTotal: "0", BathroomsTotalInteger: "0",
};

/** What a draft comes to as a listing: each answer as the listing would have it, or null where it has none that will do. */
export type AsListing = { [K in keyof Omit<ListingInput, "StandardStatus" | "ClosePrice" | "CloseDate" | "OsmlsSellerSignedInstruction">]: ListingInput[K] | null } & { OsmlsLocalFields: Answers };

/**
 * `today` is the date in the MLS's own time zone (mlsDate). Given it, an
 * agreement that has already ended is a problem; without it, only one that is
 * missing is.
 */
function readDraft(definitions: readonly FieldDefinition[], answers: DraftAnswers, today?: string) {
  const type = answers.PropertyType ?? "";
  // Every question a draft can hold an answer to. Whether this MLS takes a listing filed for its brokerage alone is asked when it is published.
  const asked = questionsFor(definitions, type, true, { brokerageOnly: true });
  const given = Object.fromEntries(asked.filter((q) => isOwnKey(answers, q.name)).map((q) => [q.name, answers[q.name]]));

  const errors: Record<string, string> = {};
  const note = (found: Record<string, string>) => {
    for (const [name, message] of Object.entries(found)) errors[name] ??= message;
  };
  let from: DraftAnswers = { ...given, StandardStatus: "Active" };
  let parsed = parseListingInput(from);
  // Some rules are looked at only once every answer makes sense by itself, so this can take a few turns.
  for (let turn = 0; !parsed.ok && turn < 5; turn++) {
    note(parsed.errors);
    const names = Object.keys(parsed.errors).flatMap((n) => (n === "Latitude" || n === "Longitude" ? ["Latitude", "Longitude"] : [n]));
    from = { ...from, ...Object.fromEntries(names.map((name) => [name, STAND_IN[name] ?? ""])) };
    parsed = parseListingInput(from);
  }
  if (!parsed.ok) throw new Error("A draft could not be read as a listing.");
  // What a new listing is held to beyond the rules for any listing (validatedNewListing): when its agreement ends, and that it has not.
  if (!given.ExpirationDate?.trim()) note({ ExpirationDate: "Enter the date the listing agreement expires." });
  else if (today != null && parsed.data.ExpirationDate != null && parsed.data.ExpirationDate <= today) note({ ExpirationDate: "Expiration date must be in the future." });
  // A contract date still to come, where what was typed is what was read (and not a stand-in for something else wrong with it).
  if (today != null && from.ListingContractDate === given.ListingContractDate) note(datesInFuture(parsed.data, today));
  const described = checkedAnswers(definitions, type, given);
  note(described.errors);

  // A draft has no status and no sale.
  const { StandardStatus: _status, ClosePrice: _price, CloseDate: _date, OsmlsBuyerRepresentation: _who, BuyerAgentMemberId: _id, BuyerAgentFullName: _name, BuyerOfficeName: _office, OsmlsSellerSignedInstruction: _signed, ...input } = parsed.data;
  void [_status, _price, _date, _who, _id, _name, _office, _signed];
  // Who sees it always has an answer: where the draft does not say, what a new listing is given.
  const asGiven = { ...input, OsmlsSeenBy: input.OsmlsSeenBy ?? "Everyone", InternetAddressDisplayYN: input.InternetAddressDisplayYN ?? true };
  const asListing = {
    ...Object.fromEntries(Object.entries(asGiven).map(([name, value]) => [name, isOwnKey(errors, name) ? null : value])),
    OsmlsLocalFields: Object.fromEntries(Object.entries(described.answers).filter(([name]) => !isOwnKey(errors, name))),
  } as AsListing;
  return { type, asked, given, errors, asListing, described: described.answers };
}

/** What a draft says, and what it needs before it could be published, by the rules a new listing is held to. */
export function draftState(definitions: readonly FieldDefinition[], answers: DraftAnswers, today?: string): DraftState {
  const { type, asked, given, errors } = readDraft(definitions, answers, today);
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

/** The listing this agent's draft was published as, if it was. */
export async function publishedAs(actor: Member, draftKey: string): Promise<string | null> {
  if (!isKey(draftKey) || !isDrafter(actor)) return null;
  const [draft] = await db.select({ ListingKey: listingDraft.ListingKey }).from(listingDraft).where(owned(actor, draftKey));
  return draft?.ListingKey ?? null;
}

export async function getDraft(actor: Member, draftKey: string) {
  if (!isKey(draftKey) || !isDrafter(actor)) return null;
  const [draft] = await db.select().from(listingDraft).where(and(owned(actor, draftKey), isNull(listingDraft.ListingKey)));
  if (!draft) return null;
  const photos = await db.select().from(draftPhoto).where(eq(draftPhoto.DraftKey, draftKey)).orderBy(asc(draftPhoto.Order));
  return { draft, photos, ...draftState(await listFieldDefinitions(), draft.Answers, await mlsDate(new Date())) };
}

/** An agent's own drafts, the last changed first. */
export async function listDrafts(actor: Member) {
  if (!isDrafter(actor)) return [];
  const drafts = await db.select().from(listingDraft).where(and(eq(listingDraft.MemberKey, actor.MemberKey), isNull(listingDraft.ListingKey))).orderBy(desc(listingDraft.ModificationTimestamp));
  if (drafts.length === 0) return [];
  const photos = await db
    .select({ DraftKey: draftPhoto.DraftKey, PhotoKey: draftPhoto.PhotoKey })
    .from(draftPhoto)
    .where(inArray(draftPhoto.DraftKey, drafts.map((d) => d.DraftKey)))
    .orderBy(asc(draftPhoto.Order));
  const definitions = await listFieldDefinitions();
  const today = await mlsDate(new Date());
  return drafts.map((draft) => {
    const its = photos.filter((p) => p.DraftKey === draft.DraftKey);
    return { draft, firstPhotoKey: its[0]?.PhotoKey ?? null, photoCount: its.length, left: draftState(definitions, draft.Answers, today).problems.length };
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
  if (draft.ListingKey) throw new DraftPublished(draft.ListingKey);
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
  // Read before the transaction, so the transaction never waits for a second connection.
  const today = await mlsDate(new Date());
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
    return { ...draftState(definitions, answers, today), conflicts };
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

export async function orderDraftPhotos(actor: Actor, draftKey: string, photoKeys: readonly string[], was: readonly (readonly string[])[]): Promise<void> {
  await db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    await holdDraft(tx, actor, draftKey, true);
    const photos = await photosOf(tx, draftKey);
    if (!canReorder(photos.map((p) => p.PhotoKey), photoKeys, was)) return;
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

// ---- Publishing ----

/**
 * Everything the review screen is given to show, and nothing it is not, with a
 * seal that stands for all of it. The screen has no other source, so whatever it
 * comes to show is sealed too. If any of it has changed by the time the agent
 * publishes, down to what a field or their office is called, or which
 * brokerage that office belongs to, the seal differs and they look again.
 */
async function reviewOf(tx: Tx, memberKey: string, draft: Draft, today: string) {
  const [by] = await tx
    .select({ agent: member, office, brokerage })
    .from(member)
    .innerJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .innerJoin(brokerage, eq(brokerage.BrokerageKey, office.OsmlsBrokerageKey))
    .where(eq(member.MemberKey, memberKey));
  if (!by) throw new ListingError("Only agents can enter listings.");
  const photos = await photosOf(tx, draft.DraftKey);
  const definitions = await listFieldDefinitions(tx);
  const read = readDraft(definitions, draft.Answers, today);
  const { problems, setAside, retired } = draftState(definitions, draft.Answers, today);
  // What publishing would refuse of a draft filed for its brokerage alone, said here first, with everything else it needs.
  if (read.asListing.OsmlsSeenBy === "Listing brokerage only") {
    if (!(await brokerageOnlyAllowed(tx))) problems.push({ name: "OsmlsSeenBy", label: "Seen by", message: NOT_TAKEN_HERE });
    else if (String(draft.Answers.OsmlsSellerSignedInstruction ?? "").trim().toLowerCase() !== "yes")
      problems.push({ name: "OsmlsSellerSignedInstruction", label: "The seller has signed that instruction", message: CONFIRM_SELLER_SIGNED });
  }
  const shown = {
    draftKey: draft.DraftKey,
    // So that a change made and then unmade is looked at again as well.
    revision: draft.Revision,
    address: draftAddress(draft.Answers),
    asListing: read.asListing,
    // As they read on the screen. What else is known about a field, such as its limits, shows in `problems` if it matters.
    definitions: fieldsFor(definitions, read.type).map((d) => ({ name: d.name, label: d.label, kind: d.kind, propertyTypes: [read.type], retired: false })),
    agent: { MemberFullName: by.agent.MemberFullName, MemberMlsId: by.agent.MemberMlsId, MemberEmail: by.agent.MemberEmail, MemberDirectPhone: by.agent.MemberDirectPhone },
    office: { OfficeKey: by.office.OfficeKey, OfficeName: by.office.OfficeName, OfficeMlsId: by.office.OfficeMlsId },
    // The brokerage that will hold the listing: the office's, as it is now. The office can go to another brokerage
    // and still be the same office, so it is sealed for itself, and the agent looks again if it has changed.
    brokerage: { BrokerageKey: by.brokerage.BrokerageKey, BrokerageName: by.brokerage.BrokerageName },
    photoKeys: photos.map((p) => p.PhotoKey),
    problems,
    setAside,
    retired,
    blank: read.asked.filter((q) => !q.required && !isOwnKey(read.given, q.name)).map((q) => q.label),
  };
  return { shown: { ...shown, seal: createHash("sha256").update(JSON.stringify(shown)).digest("hex") }, read, photos };
}

/** A draft as the listing it would become, for its agent to look over. */
export async function reviewDraft(actor: Member, draftKey: string) {
  if (!isKey(draftKey) || !isDrafter(actor)) return null;
  const today = await mlsDate(new Date());
  // In one reading, so that all of it is of the same moment.
  return db.transaction(
    async (tx) => {
      const [draft] = await tx.select().from(listingDraft).where(and(owned(actor, draftKey), isNull(listingDraft.ListingKey)));
      return draft ? (await reviewOf(tx, actor.MemberKey, draft, today)).shown : null;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/**
 * Makes a draft a listing: exactly what was reviewed, which is what `seal`
 * says, or nothing. All of it happens together, so there is never a listing
 * without its photos or a draft left behind one.
 *
 * Asked again, because a click was repeated or a reply lost, it answers with the
 * listing it already made.
 */
export async function publishDraft(actor: Actor, draftKey: string, seal: string, status: string): Promise<{ listingKey: string }> {
  const now = new Date();
  // Read before the transaction, so the transaction never waits for a second connection.
  const today = await mlsDate(now);
  return db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    let draft: Draft;
    try {
      draft = await holdDraft(tx, actor, draftKey, true);
    } catch (err) {
      if (err instanceof DraftPublished) return { listingKey: err.listingKey };
      throw err;
    }
    const { shown, read, photos } = await reviewOf(tx, actor.MemberKey, draft, today);
    if (shown.seal !== seal) throw new ReviewChanged();
    if (shown.problems.length > 0) throw new ListingError("Some things are left to finish before this can be published.");
    if (!(INITIAL_STATUSES as readonly string[]).includes(status)) throw new ListingError(`Choose ${INITIAL_STATUSES.join(" or ")}.`);

    const input = validatedNewListing({ ...read.given, StandardStatus: status }, today);
    await takePropertyTurns(tx, propertyTurnKeys(input));
    const created: Property = await createListingIn(tx, { input, answers: read.described, listingAgent: actor, actor, now, today, heldBy: shown.brokerage.BrokerageKey });
    if (photos.length > 0) {
      await tx.insert(media).values(photos.map((p, i) => ({ ResourceRecordKey: created.ListingKey, MediaType: p.MediaType, Order: i + 1, OsmlsStoragePath: p.OsmlsStoragePath, ModificationTimestamp: now })));
      await tx.insert(historyTransactional).values({
        ResourceRecordKey: created.ListingKey,
        ResourceRecordID: created.ListingId,
        ClassName: created.PropertyType,
        FieldName: "Media",
        PreviousValue: null,
        NewValue: photos.length === 1 ? "1 photo added" : `${photos.length} photos added`,
        ChangedByMemberKey: actor.MemberKey,
        ChangedByMemberID: actor.MemberMlsId,
        ModificationTimestamp: now,
      });
      // The files are the listing's from here. They stay where they are.
      await tx.delete(draftPhoto).where(eq(draftPhoto.DraftKey, draftKey));
    }
    await tx.update(listingDraft).set({ ListingKey: created.ListingKey, Answers: {}, ModificationTimestamp: now }).where(eq(listingDraft.DraftKey, draftKey));
    return { listingKey: created.ListingKey };
  });
}
