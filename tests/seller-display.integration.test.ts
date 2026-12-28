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
import { exportDisclosure, searchExport, toCsv } from "../src/lib/exports";
import { ListingError, addPhoto, createListing, getListing, updateListing } from "../src/lib/listings";
import { collectionReport, disclosureLines, listingReport, searchReport, type AgentReport, type ClientReport } from "../src/lib/reports";
import { MAX_LISTINGS_PER_REPORT, MAX_SEARCH_RESULTS } from "../src/lib/rules/local";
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
    BedroomsTotal: String(now.BedroomsTotal), BathroomsTotalInteger: String(now.BathroomsTotalInteger),
    // As the form sends them: how the seller's instructions stood when it was opened.
    OsmlsSeenByWas: now.OsmlsSeenBy, InternetAddressDisplayYNWas: now.InternetAddressDisplayYN ? "yes" : "no", Latitude: String(now.Latitude), Longitude: String(now.Longitude),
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

  it("is left out of a collection's link with no sign of it: the count of what was left out does not move", async () => {
    const shown = await make();
    const kept = await make();
    const comingSoon = await make({ StandardStatus: "Coming Soon" });
    const photo = (await addPhoto(owner, kept.ListingKey, png)).MediaKey;
    const made = await createCollection(owner, `Display ${run} a`);
    await addToCollection(owner, made.CollectionKey, [shown.ListingKey, kept.ListingKey, comingSoon.ListingKey]);
    const token = await linkTo({ collection: made.CollectionKey });
    const before = (await getSharedPage(token))!;
    expect(before.listings).toHaveLength(2);
    // What a client is already told of a status: one listing left out. That stays.
    expect(before.notes).toEqual(["1 listing in this collection is not included: client copies include only Active, Active Under Contract, Pending, Closed listings."]);

    await edit(kept, { OsmlsSeenBy: "Members only" });
    const page = (await getSharedPage(token))!;
    expect(page.listings.map((l) => l.ListingId)).toEqual([shown.ListingId]);
    // Exactly what it said before: nothing tells the client another listing is there.
    expect(page.notes).toEqual(before.notes);
    expect(JSON.stringify(page)).not.toContain(kept.ListingId);
    expect(JSON.stringify(page)).not.toMatch(/seller|public display/);

    // Alone in a collection, it leaves a page that says nothing at all was left out.
    const alone = await createCollection(owner, `Display ${run} alone`);
    await addToCollection(owner, alone.CollectionKey, [kept.ListingKey]);
    const lone = (await getSharedPage(await linkTo({ collection: alone.CollectionKey })))!;
    expect([lone.listings, lone.notes]).toEqual([[], []]);
    expect(await getSharedPhoto(token, photo)).toBeNull();
  });

  it("has no client copy, and is left off a client report of a collection or a search", async () => {
    const shown = await make({ ListPrice: "300000" });
    const kept = await make({ ListPrice: "310000", OsmlsSeenBy: "Members only" });
    expect(await listingReport(owner, kept.ListingKey, "client")).toEqual({ refused: "kept" });
    expect((await listingReport(owner, kept.ListingKey, "agent")) as AgentReport).toMatchObject({ copy: "agent" });

    const comingSoon = await make({ StandardStatus: "Coming Soon" });
    const made = await createCollection(owner, `Display ${run} b`);
    await addToCollection(owner, made.CollectionKey, [shown.ListingKey, kept.ListingKey, comingSoon.ListingKey]);
    const client = (await collectionReport(owner, made.CollectionKey, "client")) as ClientReport;
    expect(client.listings.map((l) => l.ListingId)).toEqual([shown.ListingId]);
    // What the copy says counts the status alone. The member is told of the other, apart from the copy.
    expect(client.disclosure).toMatchObject({ eligible: 1, shown: 1, omittedForStatus: 1, keptFromClients: 1 });
    expect(disclosureLines(client)).toEqual(["1 listing in this collection is not included: client copies include only Active, Active Under Contract, Pending, Closed listings."]);
    expect(JSON.stringify(client.listings)).not.toContain(kept.ListingId);
    const agent = (await collectionReport(owner, made.CollectionKey, "agent")) as AgentReport;
    expect(agent.listings.map((l) => l.ListingId).sort()).toEqual([shown.ListingId, kept.ListingId, comingSoon.ListingId].sort());

    const only = criteria({ minPrice: 300000, maxPrice: 310000 });
    const searched = (await searchReport(owner, only, "client")) as ClientReport;
    expect(searched.listings.map((l) => l.ListingId)).toEqual([shown.ListingId]);
    expect(JSON.stringify(searched)).not.toContain(kept.ListingId);
    // The copy says nothing was left out.
    expect(disclosureLines(searched)).toEqual([]);
    expect(searched.disclosure).toMatchObject({ omittedForStatus: 0, keptFromClients: 1 });
  });

  it("is left out of a client export and kept in an agent export", async () => {
    const shown = await make({ ListPrice: "320000" });
    const kept = await make({ ListPrice: "330000", OsmlsSeenBy: "Members only" });
    const only = criteria({ minPrice: 320000, maxPrice: 330000 });
    const client = (await searchExport(owner, only, "client"))!;
    // The file and its record count nothing left out. The member is told on the screen, apart from both.
    expect([client.listings, client.omittedForStatus, client.keptFromClients]).toEqual([1, 0, 1]);
    expect(exportDisclosure(client, 100)).toEqual(["The file holds 1 listing.", expect.stringMatching(/^1 listing is not in this client export because its seller has kept it from public display\. This note is for you only/)]);
    expect(toCsv(client)).toContain(shown.ListingId);
    expect(toCsv(client)).not.toContain(kept.ListingId);
    expect(toCsv((await searchExport(owner, only, "agent"))!)).toContain(kept.ListingId);
  });
});

describe("at the limit of what a search reads", () => {
  it("a hidden listing ranked first takes no place: a client still gets all 100, and nothing says the search was cut off", async () => {
    const city = `Limit${run}`;
    // The hidden one is the cheapest, so a search by price reads it first.
    const hidden = await make({ City: city, ListPrice: "100000", OsmlsSeenBy: "Members only" });
    const open: Property[] = [];
    for (let i = 0; i < MAX_SEARCH_RESULTS; i++) open.push(await make({ City: city, ListPrice: String(200000 + i * 1000) }));
    const all = criteria({ city });

    const report = (await searchReport(owner, all, "client")) as ClientReport;
    expect(report.disclosure).toMatchObject({ eligible: MAX_SEARCH_RESULTS, totalIsExact: true, omittedForStatus: 0, keptFromClients: 1 });
    // Every listing a client may have was read, so the copy does not say otherwise. It shows as many as a report holds.
    expect(disclosureLines(report)).toEqual([`Showing the first ${MAX_LISTINGS_PER_REPORT} of ${MAX_SEARCH_RESULTS} listings.`]);
    expect(JSON.stringify(report.listings)).not.toContain(hidden.ListingId);

    const file = (await searchExport(owner, all, "client"))!;
    expect([file.listings, file.omittedForStatus, file.searchCutOff, file.keptFromClients]).toEqual([MAX_SEARCH_RESULTS, 0, false, 1]);
    expect(file.rows.map((r) => r[0]).sort()).toEqual(open.map((l) => l.ListingId).sort());
    expect(toCsv(file)).not.toContain(hidden.ListingId);

    // A member's own search and copies are as before: 101 found, 100 read, and it says so.
    const agent = (await searchReport(owner, all, "agent")) as AgentReport;
    expect(agent.disclosure.totalIsExact).toBe(false);
    const agentFile = (await searchExport(owner, all, "agent"))!;
    expect([agentFile.listings, agentFile.searchCutOff]).toEqual([MAX_SEARCH_RESULTS, true]);
    expect(toCsv(agentFile)).toContain(hidden.ListingId);

    // One more a client may have, and now the search really is cut off, and says so.
    await make({ City: city, ListPrice: "900000" });
    expect(((await searchReport(owner, all, "client")) as ClientReport).disclosure.totalIsExact).toBe(false);
    expect((await searchExport(owner, all, "client"))!.searchCutOff).toBe(true);
  }, 120_000);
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

  it("gives a client the ZIP code without the four digits that can narrow it to one building", async () => {
    const listing = await make({ InternetAddressDisplayYN: "no", PostalCode: "96571-4321" });
    const page = (await getSharedPage(await linkTo({ listing: listing.ListingKey })))!;
    expect(page.listings[0]).toMatchObject({ PostalCode: "96571", UnparsedAddress: `Address withheld, ${CITY}, WA 96571` });
    // The whole ZIP+4 is looked for, not its last four digits, which a made-up name or a time can hold by chance.
    expect(JSON.stringify(page)).not.toContain("96571-4321");
    // Where the address is shown, the ZIP code is as entered.
    const shown = await make({ PostalCode: "96571-4321" });
    expect((await getSharedPage(await linkTo({ listing: shown.ListingKey })))!.listings[0].PostalCode).toBe("96571-4321");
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
