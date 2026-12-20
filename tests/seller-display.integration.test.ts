/*
 * The seller's instructions on who sees a listing, against the test database:
 * that each always has an answer and its changes are on record, and that every
 * copy made for a client honours them: links (old and new), their photos,
 * client reports and client exports. Members still see everything.
 */
import { randomUUID } from "node:crypto";
import { and, eq, like, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { collection, historyTransactional, member, share, type Member, type Property } from "../src/db/schema";
import { publishDraft, reviewDraft, saveDraft } from "../src/lib/drafts";
import { searchExport, toCsv } from "../src/lib/exports";
import { ListingError, addPhoto, createListing, getListing, updateListing } from "../src/lib/listings";
import { collectionReport, disclosureLines, listingReport, searchReport, type AgentReport, type ClientReport } from "../src/lib/reports";
import { addToCollection, createCollection } from "../src/lib/saved-work";
import { DEFAULT_CRITERIA, type SearchCriteria } from "../src/lib/search-criteria";
import { createShare, getSharedPage, getSharedPhoto } from "../src/lib/shares";

const run = Date.now();
const CITY = `Display${run}`;
const STREET = `Withheld Way ${run}`;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
let owner: Member;
let other: Member;
let serial = 0;

const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31",
  StreetNumber: String(++serial), StreetName: STREET, City: CITY, StateOrProvince: "WA", PostalCode: "96571",
  BedroomsTotal: "3", BathroomsTotalInteger: "2", Latitude: "47.6", Longitude: "-122.3", ...changes,
});
const make = (changes: Record<string, unknown> = {}) => createListing(owner, fields(changes));
/** The listing as its form would send it back, with some answers changed. */
const edit = async (listing: Property, changes: Record<string, unknown>) => {
  const now = (await getListing(listing.ListingKey, owner))!.listing;
  return updateListing(owner, listing.ListingKey, {
    StandardStatus: now.StandardStatus, PropertyType: now.PropertyType, ListPrice: String(now.ListPrice), ListingContractDate: now.ListingContractDate,
    StreetNumber: now.StreetNumber, StreetName: now.StreetName, City: now.City, StateOrProvince: now.StateOrProvince, PostalCode: now.PostalCode,
    BedroomsTotal: String(now.BedroomsTotal), BathroomsTotalInteger: String(now.BathroomsTotalInteger), Latitude: String(now.Latitude), Longitude: String(now.Longitude),
    ...changes,
  });
};
const stored = async (listing: Property) => (await getListing(listing.ListingKey, owner))!.listing;
const historyOf = (listing: Property, field: string) =>
  db.select().from(historyTransactional).where(and(eq(historyTransactional.ResourceRecordKey, listing.ListingKey), eq(historyTransactional.FieldName, field)));
const tokenOf = (link: string) => link.split("/").pop()!;
const linkTo = async (target: Parameters<typeof createShare>[1]) => tokenOf((await createShare(owner, target, {})).link);
const criteria = (changes: Partial<SearchCriteria> = {}): SearchCriteria => ({ ...DEFAULT_CRITERIA, city: CITY, statuses: [], sort: "price_low", ...changes });
const refusal = async (attempt: Promise<unknown>) => {
  const error = await attempt.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ListingError);
  return error as ListingError;
};

beforeAll(async () => {
  const members = await db.select().from(member);
  owner = members.find((m) => m.MemberMlsId === "AG1001")!;
  other = members.find((m) => m.MemberMlsId === "AG2001")!;
});
afterAll(async () => {
  await db.delete(share).where(or(eq(share.MemberKey, owner.MemberKey), eq(share.MemberKey, other.MemberKey)));
  await db.delete(collection).where(like(collection.CollectionName, `Display ${run}%`));
  await pool.end();
});

describe("the two instructions on a listing", () => {
  it("a new listing is seen by everyone with its address shown, unless its entry says otherwise", async () => {
    const plain = await make();
    expect([plain.OsmlsSeenBy, plain.InternetAddressDisplayYN]).toEqual(["Everyone", true]);
    const kept = await make({ OsmlsSeenBy: "Members only", InternetAddressDisplayYN: "no" });
    expect([kept.OsmlsSeenBy, kept.InternetAddressDisplayYN]).toEqual(["Members only", false]);
  });

  it("refuses an answer that is not offered", async () => {
    expect((await refusal(make({ OsmlsSeenBy: "Nobody" }))).fieldErrors).toHaveProperty("OsmlsSeenBy");
    // Kept for the listing brokerage only is not offered at entry yet.
    expect((await refusal(make({ OsmlsSeenBy: "Listing brokerage only" }))).fieldErrors).toHaveProperty("OsmlsSeenBy");
    expect((await refusal(make({ InternetAddressDisplayYN: "perhaps" }))).fieldErrors).toHaveProperty("InternetAddressDisplayYN");
  });

  it("records each change, with who made it, and both ways", async () => {
    const listing = await make();
    const first = await edit(listing, { OsmlsSeenBy: "Members only", InternetAddressDisplayYN: "no" });
    expect(first.changedFields.sort()).toEqual(["InternetAddressDisplayYN", "OsmlsSeenBy"]);
    await edit(listing, { OsmlsSeenBy: "Everyone", InternetAddressDisplayYN: "yes" });
    expect((await historyOf(listing, "OsmlsSeenBy")).map((h) => [h.PreviousValue, h.NewValue, h.ChangedByMemberID])).toEqual([
      ["Everyone", "Members only", owner.MemberMlsId],
      ["Members only", "Everyone", owner.MemberMlsId],
    ]);
    expect((await historyOf(listing, "InternetAddressDisplayYN")).map((h) => [h.PreviousValue, h.NewValue])).toEqual([["Yes", "No"], ["No", "Yes"]]);
  });

  it("moves the listing's modification time, so a reader of what changed sees it", async () => {
    const listing = await make();
    await edit(listing, { InternetAddressDisplayYN: "no" });
    expect((await stored(listing)).ModificationTimestamp.getTime()).toBeGreaterThan(listing.ModificationTimestamp.getTime());
  });

  it("keeps both as they are when a form does not say, as one opened before they were asked would not", async () => {
    const listing = await make({ OsmlsSeenBy: "Members only", InternetAddressDisplayYN: "no" });
    const saved = await edit(listing, { ListPrice: "510000" });
    expect(saved.changedFields).toEqual(["ListPrice"]);
    expect([saved.listing.OsmlsSeenBy, saved.listing.InternetAddressDisplayYN]).toEqual(["Members only", false]);
    // Blank is "did not say", too.
    const again = await edit(listing, { OsmlsSeenBy: "", InternetAddressDisplayYN: "" });
    expect(again.changedFields).toEqual([]);
  });

  it("a draft carries them to the listing it becomes, which is never public first", async () => {
    const key = randomUUID();
    const answers = { ...fields({ OsmlsSeenBy: "Members only", InternetAddressDisplayYN: "no" }) } as Record<string, unknown>;
    delete answers.StandardStatus;
    await saveDraft(owner, key, Object.fromEntries(Object.entries(answers).map(([k, now]) => [k, { was: [""], now: String(now) }])), false);
    const review = (await reviewDraft(owner, key))!;
    expect(review.problems).toEqual([]);
    expect([review.asListing.OsmlsSeenBy, review.asListing.InternetAddressDisplayYN]).toEqual(["Members only", false]);
    const { listingKey } = await publishDraft(owner, key, review.seal, "Active");
    const made = (await getListing(listingKey, owner))!.listing;
    expect([made.OsmlsSeenBy, made.InternetAddressDisplayYN]).toEqual(["Members only", false]);
    expect(await historyOf(made, "OsmlsSeenBy")).toEqual([]);
  });

  it("members see a withheld listing whole", async () => {
    const listing = await make({ OsmlsSeenBy: "Members only", InternetAddressDisplayYN: "no" });
    const seen = (await getListing(listing.ListingKey, other))!.listing;
    expect(seen.UnparsedAddress).toContain(STREET);
    expect(seen.Latitude).toBe(47.6);
  });
});

describe("a listing kept from the public", () => {
  it("cannot be given a client link, and says why", async () => {
    const listing = await make({ OsmlsSeenBy: "Members only" });
    expect((await refusal(createShare(owner, { listing: listing.ListingKey }, {}))).message).toMatch(/seller has kept this listing from public display/);
  });

  it("a link already sent stops showing it, photos included, and shows it again if the seller relents", async () => {
    const listing = await make();
    const photo = (await addPhoto(owner, listing.ListingKey, png)).MediaKey;
    const token = await linkTo({ listing: listing.ListingKey });
    expect((await getSharedPage(token))!.listings).toHaveLength(1);
    expect(await getSharedPhoto(token, photo)).not.toBeNull();

    await edit(listing, { OsmlsSeenBy: "Members only" });
    const kept = (await getSharedPage(token))!;
    expect(kept.listings).toEqual([]);
    expect(JSON.stringify(kept)).not.toContain(STREET);
    expect(await getSharedPhoto(token, photo)).toBeNull();

    await edit(listing, { OsmlsSeenBy: "Everyone" });
    expect((await getSharedPage(token))!.listings).toHaveLength(1);
    expect(await getSharedPhoto(token, photo)).not.toBeNull();
  });

  it("is left out of a collection's link and counted, with nothing said of which it was", async () => {
    const shown = await make();
    const kept = await make();
    const photo = (await addPhoto(owner, kept.ListingKey, png)).MediaKey;
    const made = await createCollection(owner, `Display ${run} a`);
    await addToCollection(owner, made.CollectionKey, [shown.ListingKey, kept.ListingKey]);
    const token = await linkTo({ collection: made.CollectionKey });
    expect((await getSharedPage(token))!.listings).toHaveLength(2);

    await edit(kept, { OsmlsSeenBy: "Members only" });
    const page = (await getSharedPage(token))!;
    expect(page.listings.map((l) => l.ListingId)).toEqual([shown.ListingId]);
    expect(page.notes.join(" ")).toMatch(/1 listing in this collection is not included/);
    expect(JSON.stringify(page)).not.toContain(kept.ListingId);
    expect(await getSharedPhoto(token, photo)).toBeNull();
  });

  it("has no client copy, and is left off a client report of a collection or a search", async () => {
    const shown = await make({ ListPrice: "300000" });
    const kept = await make({ ListPrice: "310000", OsmlsSeenBy: "Members only" });
    expect(await listingReport(owner, kept.ListingKey, "client")).toMatchObject({ refused: true, why: expect.stringMatching(/kept this listing from public display/) });
    expect((await listingReport(owner, kept.ListingKey, "agent")) as AgentReport).toMatchObject({ copy: "agent" });

    const made = await createCollection(owner, `Display ${run} b`);
    await addToCollection(owner, made.CollectionKey, [shown.ListingKey, kept.ListingKey]);
    const client = (await collectionReport(owner, made.CollectionKey, "client")) as ClientReport;
    expect(client.listings.map((l) => l.ListingId)).toEqual([shown.ListingId]);
    expect(client.disclosure.omittedForStatus).toBe(1);
    expect(disclosureLines(client).join(" ")).toMatch(/none a seller has kept from public display/);
    const agent = (await collectionReport(owner, made.CollectionKey, "agent")) as AgentReport;
    expect(agent.listings.map((l) => l.ListingId).sort()).toEqual([shown.ListingId, kept.ListingId].sort());

    const only = criteria({ minPrice: 300000, maxPrice: 310000 });
    const searched = (await searchReport(owner, only, "client")) as ClientReport;
    expect(searched.listings.map((l) => l.ListingId)).toEqual([shown.ListingId]);
    expect(JSON.stringify(searched)).not.toContain(kept.ListingId);
  });

  it("is left out of a client export and kept in an agent export", async () => {
    const shown = await make({ ListPrice: "320000" });
    const kept = await make({ ListPrice: "330000", OsmlsSeenBy: "Members only" });
    const only = criteria({ minPrice: 320000, maxPrice: 330000 });
    const client = (await searchExport(owner, only, "client"))!;
    expect(client.listings).toBe(1);
    expect(client.omittedForStatus).toBe(1);
    expect(toCsv(client)).toContain(shown.ListingId);
    expect(toCsv(client)).not.toContain(kept.ListingId);
    expect(toCsv((await searchExport(owner, only, "agent"))!)).toContain(kept.ListingId);
  });
});

describe("an address withheld from the public", () => {
  it("a client link shows the listing with its place and without its street address", async () => {
    const listing = await make({ InternetAddressDisplayYN: "no" });
    const photo = (await addPhoto(owner, listing.ListingKey, png)).MediaKey;
    const token = await linkTo({ listing: listing.ListingKey });
    const page = (await getSharedPage(token))!;
    expect(page.listings).toHaveLength(1);
    expect(page.listings[0].UnparsedAddress).toBe(`Address withheld, ${CITY}, WA 96571`);
    expect(JSON.stringify(page)).not.toContain(STREET);
    // Neither the pin nor any part of the address is among what a client is given.
    for (const name of ["StreetNumber", "StreetName", "UnitNumber", "Latitude", "Longitude", "ParcelNumber"]) expect(page.listings[0]).not.toHaveProperty(name);
    // The listing is still shown, so its photos are.
    expect(await getSharedPhoto(token, photo)).not.toBeNull();
  });

  it("a link already sent loses the address at once, and has it back if the seller relents", async () => {
    const listing = await make();
    const token = await linkTo({ listing: listing.ListingKey });
    expect(JSON.stringify(await getSharedPage(token))).toContain(STREET);
    await edit(listing, { InternetAddressDisplayYN: "no" });
    expect(JSON.stringify(await getSharedPage(token))).not.toContain(STREET);
    await edit(listing, { InternetAddressDisplayYN: "yes" });
    expect(JSON.stringify(await getSharedPage(token))).toContain(STREET);
  });

  it("a client report and a client export have no street address; the agent's own copies do", async () => {
    const listing = await make({ ListPrice: "340000", InternetAddressDisplayYN: "no" });
    const client = (await listingReport(owner, listing.ListingKey, "client")) as ClientReport;
    expect(client.listings[0].UnparsedAddress).toBe(`Address withheld, ${CITY}, WA 96571`);
    expect(JSON.stringify(client)).not.toContain(STREET);
    const agent = (await listingReport(owner, listing.ListingKey, "agent")) as AgentReport;
    expect(agent.listings[0].UnparsedAddress).toContain(STREET);

    const only = criteria({ minPrice: 340000, maxPrice: 340000 });
    expect(toCsv((await searchExport(owner, only, "client"))!)).not.toContain(STREET);
    expect(toCsv((await searchExport(owner, only, "client"))!)).toContain(listing.ListingId);
    expect(toCsv((await searchExport(owner, only, "agent"))!)).toContain(STREET);
    const searched = (await searchReport(owner, only, "client")) as ClientReport;
    expect(JSON.stringify(searched)).not.toContain(STREET);
  });
});
