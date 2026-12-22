/*
 * A listing filed for its brokerage alone, against the test database: that it
 * can be filed only where the MLS takes such listings and the seller's
 * instruction is confirmed; that its own brokerage and MLS staff have all of
 * it; and that for every other member it is not there, in each place a listing
 * can appear and each way one can be found out sideways.
 */
import { randomUUID } from "node:crypto";
import { eq, like, or, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { collection, member, savedSearch, share, visibilitySettings, type Member, type Property } from "../src/db/schema";
import { EVERYTHING, NO_ONE, seesListing, sightOf } from "../src/lib/access";
import { getActivity } from "../src/lib/activity";
import { sendDueAlerts, setAlertFrequency } from "../src/lib/alerts";
import { withBrokerage } from "../src/lib/brokerage";
import { flagsOnListing, raiseFlag } from "../src/lib/compliance";
import { reassignListing } from "../src/lib/changing-hands";
import { addDocument, getDocumentForViewer, removeDocument, replaceDocument, updateDocument } from "../src/lib/documents";
import { reviewDraft, saveDraft } from "../src/lib/drafts";
import { commitImport, getImport, previewImport } from "../src/lib/imports";
import { MAX_LISTINGS_PER_COLLECTION } from "../src/lib/rules/local";
import { searchExport, toCsv } from "../src/lib/exports";
import { ListingError, addPhoto, brokerageOnlyAllowed, countUnanswered, createListing, getListing, getPhotoFor, hasListings, orderPhotos, removePhoto, searchListings, searchPins, updateListing } from "../src/lib/listings";
import { listFieldDefinitions } from "../src/lib/field-definitions";
import type { Mail } from "../src/lib/mail";
import { defaultComparableCriteria, findComparables } from "../src/lib/market-research";
import { getMarketTime } from "../src/lib/market-time";
import { collectionReport, listingReport, searchReport, type AgentReport } from "../src/lib/reports";
import { addToCollection, createCollection, createSavedSearch, getCollection, listCollections } from "../src/lib/saved-work";
import { DEFAULT_CRITERIA, criteriaToFilters, type SearchCriteria } from "../src/lib/search-criteria";
import { createShare, getSharedPage } from "../src/lib/shares";
import { getVisibilitySettingsHistory, latestVisibilitySettings, saveVisibilitySettings } from "../src/lib/visibility";

const run = Date.now();
const CITY = `Confidence${run}`;
const STREET = `Exclusive Ln ${run}`;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const pdf = new TextEncoder().encode("%PDF-1.4\n% confidential\n%%EOF\n");
type Loaded = NonNullable<Awaited<ReturnType<typeof withBrokerage<Member>>>>;
let agent: Loaded; // The listing agent.
let colleague: Loaded; // Another agent of the same brokerage.
let outsider: Loaded; // An agent of another brokerage.
let staff: Loaded;
let serial = 0;

const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31",
  StreetNumber: String(++serial), StreetName: STREET, City: CITY, StateOrProvince: "WA", PostalCode: "96573",
  BedroomsTotal: "3", BathroomsTotalInteger: "2", Latitude: "26.5", Longitude: "86.5", ...changes,
});
const filed = { OsmlsSeenBy: "Listing brokerage only", OsmlsSellerSignedInstruction: "yes" };
const make = (changes: Record<string, unknown> = {}, by: Loaded = agent) => createListing(by, fields(changes));
const edit = async (listing: Property, changes: Record<string, unknown>, by: Loaded = agent) => {
  const now = (await getListing(listing.ListingKey, staff))!.listing;
  return updateListing(by, listing.ListingKey, {
    StandardStatus: now.StandardStatus, PropertyType: now.PropertyType, ListPrice: String(now.ListPrice), ListingContractDate: now.ListingContractDate,
    StreetNumber: now.StreetNumber, StreetName: now.StreetName, City: now.City, StateOrProvince: now.StateOrProvince, PostalCode: now.PostalCode,
    BedroomsTotal: String(now.BedroomsTotal), BathroomsTotalInteger: String(now.BathroomsTotalInteger),
    // As the form sends them: how the seller's instructions stood when it was opened.
    OsmlsSeenByWas: now.OsmlsSeenBy, InternetAddressDisplayYNWas: now.InternetAddressDisplayYN ? "yes" : "no", Latitude: String(now.Latitude), Longitude: String(now.Longitude),
    ...changes,
  });
};
const criteria = (changes: Partial<SearchCriteria> = {}): SearchCriteria => ({ ...DEFAULT_CRITERIA, city: CITY, statuses: [], sort: "price_low", ...changes });
const found = async (who: Loaded, changes: Partial<SearchCriteria> = {}) => (await searchListings(criteriaToFilters(criteria(changes), who))).rows.map((r) => r.listing.ListingId);
const refusal = async (attempt: Promise<unknown>) => {
  const error = await attempt.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ListingError);
  return error as ListingError;
};
const allow = async (allowed: "yes" | "no") => saveVisibilitySettings(staff, allowed, (await latestVisibilitySettings()).version, `Test ${run}`);

beforeAll(async () => {
  const members = await db.select().from(member);
  const loaded = async (id: string) => (await withBrokerage(db, members.find((m) => m.MemberMlsId === id)!))!;
  [agent, colleague, outsider, staff] = [await loaded("AG1001"), await loaded("AG1002"), await loaded("AG2001"), await loaded("ST0001")];
  expect(agent.OsmlsBrokerageKey).toBe(colleague.OsmlsBrokerageKey);
  expect(agent.OsmlsBrokerageKey).not.toBe(outsider.OsmlsBrokerageKey);
});
afterAll(async () => {
  await db.delete(share).where(or(eq(share.MemberKey, agent.MemberKey), eq(share.MemberKey, outsider.MemberKey)));
  await db.delete(collection).where(like(collection.CollectionName, `Confidence ${run}%`));
  await db.delete(savedSearch).where(like(savedSearch.SavedSearchName, `Confidence ${run}%`));
  // As installed, for whatever runs next.
  await db.delete(visibilitySettings).where(sql`"Version" > 1`);
  await pool.end();
});

describe("whether a listing may be filed for its brokerage alone", () => {
  it("is not taken as installed: by its agent, on a change, or by MLS staff", async () => {
    expect(await brokerageOnlyAllowed()).toBe(false);
    expect((await refusal(make(filed))).fieldErrors).toEqual({ OsmlsSeenBy: "This MLS does not take listings filed for the listing brokerage only." });
    const listing = await make();
    expect((await refusal(edit(listing, filed))).fieldErrors).toHaveProperty("OsmlsSeenBy");
    expect((await refusal(updateListing(staff, listing.ListingKey, { ...fields({ StreetNumber: listing.StreetNumber }), ...filed }, "Trying it as staff"))).fieldErrors).toHaveProperty("OsmlsSeenBy");
    expect((await getListing(listing.ListingKey, staff))!.listing.OsmlsSeenBy).toBe("Everyone");
  });

  it("is the MLS's setting, changed by staff who manage settings, with a reason and on record", async () => {
    await expect(saveVisibilitySettings(agent, "yes", 1, "An agent trying")).rejects.toThrow("Not found.");
    await expect(saveVisibilitySettings(staff, "perhaps", 1, "x")).rejects.toThrow("Choose whether this MLS takes such listings.");
    await expect(saveVisibilitySettings(staff, "yes", 1, "")).rejects.toBeInstanceOf(ListingError);
    await expect(saveVisibilitySettings(staff, "yes", 99, "Out of date")).rejects.toThrow(/Someone else changed this setting/);
    const now = await allow("yes");
    expect(now).toMatchObject({ brokerageOnlyAllowed: true });
    expect((await getVisibilitySettingsHistory(staff))![0]).toMatchObject({ version: now.version, brokerageOnlyAllowed: true, by: staff.MemberFullName, reason: `Test ${run}` });
    expect(await getVisibilitySettingsHistory(agent)).toBeNull();
  });

  it("needs the seller's signed instruction confirmed, when a listing is filed so and when one is changed to it", async () => {
    expect((await refusal(make({ OsmlsSeenBy: "Listing brokerage only" }))).fieldErrors).toHaveProperty("OsmlsSellerSignedInstruction");
    expect((await refusal(make({ ...filed, OsmlsSellerSignedInstruction: "no" }))).fieldErrors).toHaveProperty("OsmlsSellerSignedInstruction");
    const listing = await make();
    expect((await refusal(edit(listing, { OsmlsSeenBy: "Listing brokerage only" }))).fieldErrors).toHaveProperty("OsmlsSellerSignedInstruction");
    const changed = await edit(listing, filed);
    // The change is the record. The confirmation is not a field of the listing.
    expect(changed.changedFields).toEqual(["OsmlsSeenBy"]);
    expect(changed.listing).not.toHaveProperty("OsmlsSellerSignedInstruction");
    // Once filed so, saving it again asks nothing more.
    expect((await edit(listing, { ListPrice: "505000", OsmlsSeenBy: "Listing brokerage only" })).changedFields).toEqual(["ListPrice"]);
  });

  it("one already filed stays as it is when the MLS stops taking them, and can still be worked on and opened up", async () => {
    const listing = await make(filed);
    await allow("no");
    try {
      expect((await edit(listing, { ListPrice: "515000", OsmlsSeenBy: "Listing brokerage only" })).listing.OsmlsSeenBy).toBe("Listing brokerage only");
      expect((await refusal(make(filed))).fieldErrors).toHaveProperty("OsmlsSeenBy");
      expect((await edit(listing, { OsmlsSeenBy: "Members only" })).listing.OsmlsSeenBy).toBe("Members only");
      // And cannot then be filed so again.
      expect((await refusal(edit(listing, filed))).fieldErrors).toHaveProperty("OsmlsSeenBy");
    } finally {
      await allow("yes");
    }
  });
});

describe("who a listing filed for its brokerage alone is there for", () => {
  it("the one rule: MLS staff, and active members with the brokerage that holds it, and no one else", async () => {
    const listing = await make(filed);
    const sees = (who: Parameters<typeof sightOf>[0]) => seesListing(sightOf(who), listing);
    expect([sees(agent), sees(colleague), sees(staff)]).toEqual([true, true, true]);
    expect([sees(outsider), sees(null), seesListing(NO_ONE, listing)]).toEqual([false, false, false]);
    // Suspended, they have none of it, whoever they are.
    expect([sees({ ...agent, MemberStatus: "Inactive" }), sees({ ...staff, MemberStatus: "Inactive" })]).toEqual([false, false]);
    // Its own agent, gone to another brokerage: the listing stays with the brokerage, and is no longer theirs to see.
    expect(sees({ ...agent, OsmlsBrokerageKey: outsider.OsmlsBrokerageKey })).toBe(false);
    // Someone whose brokerage was not read is shown less, never more.
    expect(sees({ MemberStatus: "Active", OsmlsRole: "agent" })).toBe(false);
    // An ordinary listing is there for all of them.
    const ordinary = await make();
    expect([outsider, null].map((who) => seesListing(sightOf(who), ordinary))).toEqual([true, true]);
  });

  it("its own brokerage and MLS staff have all of it", async () => {
    const listing = await make(filed);
    const photo = await addPhoto(agent, listing.ListingKey, png);
    for (const who of [agent, colleague, staff]) {
      expect((await getListing(listing.ListingKey, who))!.listing.ListingId, who.MemberMlsId).toBe(listing.ListingId);
      expect(await found(who, { listingId: listing.ListingId }), who.MemberMlsId).toEqual([listing.ListingId]);
      expect((await getPhotoFor(sightOf(who), photo.MediaKey))?.MediaKey, who.MemberMlsId).toBe(photo.MediaKey);
    }
    // It is in no client's hands, whoever asks.
    expect((await refusal(createShare(agent, { listing: listing.ListingKey }, {}))).message).toMatch(/kept this listing from public display/);
    expect(await listingReport(agent, listing.ListingKey, "client")).toEqual({ refused: "kept" });
  });
});

describe("for a member of another brokerage it is not there", () => {
  let hidden: Property;
  let open: Property;
  let photoKey: string;
  let documentKey: string;

  beforeAll(async () => {
    open = await make({ ListPrice: "400000" });
    hidden = await make({ ...filed, ListPrice: "410000" });
    photoKey = (await addPhoto(agent, hidden.ListingKey, png)).MediaKey;
    // Open to "all MLS members", which here means all who may see the listing.
    documentKey = (await addDocument(agent, hidden.ListingKey, { bytes: pdf, name: "Disclosure.pdf", permission: "Private" })).MediaKey;
  });

  it("the listing, its photo and its documents, asked for by their keys", async () => {
    expect(await getListing(hidden.ListingKey, outsider)).toBeNull();
    expect(await getPhotoFor(sightOf(outsider), photoKey)).toBeNull();
    expect(await getDocumentForViewer(outsider, documentKey)).toBeNull();
    expect((await getDocumentForViewer(colleague, documentKey))?.MediaKey).toBe(documentKey);
    expect(await listingReport(outsider, hidden.ListingKey, "agent")).toBeNull();
    // Exactly as a key that is no listing's.
    expect(await getListing("00000000-0000-4000-8000-000000000000", outsider)).toBeNull();
  });

  it("a search, by any way of asking, and its counts", async () => {
    for (const ask of [{}, { listingId: hidden.ListingId }, { address: STREET }, { text: hidden.ListingId }, { minPrice: 410000, maxPrice: 410000 }, { mine: false }] as Partial<SearchCriteria>[])
      expect(await found(outsider, ask), JSON.stringify(ask)).not.toContain(hidden.ListingId);
    const filters = criteriaToFilters(criteria(), outsider);
    const theirs = await searchListings(filters);
    const own = await searchListings(criteriaToFilters(criteria(), colleague));
    // Fewer in every count by exactly those filed in confidence, and no sign that there are more.
    const inConfidence = Number((await db.execute(sql`select count(*)::int as n from "Property" where "City" = ${CITY} and "OsmlsSeenBy" = 'Listing brokerage only'`)).rows[0].n);
    expect(inConfidence).toBeGreaterThan(0);
    expect([own.total - theirs.total, theirs.truncated]).toEqual([inConfidence, false]);
    expect(theirs.rows.every((r) => r.listing.OsmlsSeenBy !== "Listing brokerage only")).toBe(true);
    expect(theirs.rows.map((r) => r.listing.ListingId)).toContain(open.ListingId);
    // Sorted either way by the price it has, it is in neither end.
    for (const sort of ["price_low", "price_high", "changed", "dom_high"] as const) expect(await found(outsider, { sort }), sort).not.toContain(hidden.ListingId);
    // The map, the area search, and the count of listings with an unanswered question.
    expect((await searchPins(filters)).map((p) => p.id)).not.toContain(hidden.ListingId);
    expect((await searchPins(criteriaToFilters(criteria(), colleague))).map((p) => p.id)).toContain(hidden.ListingId);
    expect(await found(outsider, { bounds: "86.4,26.4,86.6,26.6" } as Partial<SearchCriteria>)).not.toContain(hidden.ListingId);
    const definitions = await listFieldDefinitions();
    const asked = { ...criteria(), fields: Object.fromEntries(definitions.filter((d) => d.searchable && !d.retired && d.kind === "number").slice(0, 1).map((d) => [d.name, { min: 0 }])) };
    expect((await countUnanswered(criteriaToFilters(asked, colleague), definitions)).total - (await countUnanswered(criteriaToFilters(asked, outsider), definitions)).total).toBeGreaterThanOrEqual(0);
    // An MLS whose only listings are another brokerage's, filed in confidence, looks to them like one with none.
    expect(await hasListings({ everything: false, brokerageKey: "00000000-0000-4000-8000-000000000000" })).toBe(true);
    expect(await hasListings(EVERYTHING)).toBe(true);
  });

  it("their own copies and exports of a search", async () => {
    const report = (await searchReport(outsider, criteria(), "agent")) as AgentReport;
    expect(report.listings.map((l) => l.ListingId)).not.toContain(hidden.ListingId);
    expect(report.disclosure).toMatchObject({ totalIsExact: true, omittedForStatus: 0 });
    const file = (await searchExport(outsider, criteria(), "agent"))!;
    expect(toCsv(file)).not.toContain(hidden.ListingId);
    expect(toCsv(file)).not.toContain(hidden.StreetNumber + " " + STREET);
    expect(toCsv((await searchExport(colleague, criteria(), "agent"))!)).toContain(hidden.ListingId);
  });

  it("comparables, and another listing's cumulative days on market", async () => {
    const subject = (await getListing(open.ListingKey, outsider))!.listing;
    const wide = { ...defaultComparableCriteria(subject), statuses: ["Active" as const], area: "zip" as const };
    expect((await findComparables(subject, wide, sightOf(outsider))).map((c) => c.listing.ListingId)).not.toContain(hidden.ListingId);
    expect((await findComparables(subject, wide, sightOf(colleague))).map((c) => c.listing.ListingId)).toContain(hidden.ListingId);

    // A property listed in confidence, ended, and listed again by another brokerage: the later listing's figure
    // neither counts the earlier one nor names it, for anyone.
    const address = { StreetNumber: "7001", StreetName: `Relisted Rd ${run}`, ParcelNumber: `REL-${run}`, CountyOrParish: `County ${run}` };
    const first = await createListing(agent, fields({ ...address, ...filed }), { at: new Date("2026-03-01T12:00:00Z") });
    await updateListing(staff, first.ListingKey, { ...fields(address), StandardStatus: "Canceled", OsmlsSeenBy: "Listing brokerage only" }, "Ended for the test", { at: new Date("2026-03-21T12:00:00Z") });
    const second = await createListing(outsider, fields(address), { at: new Date("2026-03-25T12:00:00Z") });
    const asOf = new Date("2026-04-04T12:00:00Z");
    const time = (await getMarketTime([second.ListingKey], { asOf })).get(second.ListingKey)!;
    expect([time.daysOnMarket, time.cumulativeDaysOnMarket, time.continues]).toEqual([10, 10, []]);
    // Opened to members, the same earlier listing is counted and named as any other is.
    await db.execute(sql`update "Property" set "OsmlsSeenBy" = 'Members only' where "ListingKey" = ${first.ListingKey}`);
    const then = (await getMarketTime([second.ListingKey], { asOf })).get(second.ListingKey)!;
    expect([then.cumulativeDaysOnMarket, then.continues]).toEqual([30, [first.ListingId]]);
  });

  it("flags: it cannot be flagged, and a flag they raised before is no longer shown to them", async () => {
    await expect(raiseFlag(outsider, hidden.ListingKey, { category: "Other", description: "Trying to flag what is not there" })).rejects.toThrow("Not found.");
    const later = await make();
    await raiseFlag(outsider, later.ListingKey, { category: "Other", description: `Raised while it could be seen ${run}` });
    expect(await flagsOnListing(outsider, later.ListingKey)).toHaveLength(1);
    await edit(later, filed);
    expect(await flagsOnListing(outsider, later.ListingKey)).toEqual([]);
    // Its own side still has it.
    expect(await flagsOnListing(agent, later.ListingKey)).toHaveLength(1);
  });
});

describe("a listing that could be seen and is then filed for its brokerage alone", () => {
  it("leaves a collection it was in, its count, its copies and its link, and cannot be put back", async () => {
    const stays = await make();
    const goes = await make();
    const theirs = await createCollection(outsider, `Confidence ${run} a`);
    await addToCollection(outsider, theirs.CollectionKey, [stays.ListingKey, goes.ListingKey]);
    const token = (await createShare(outsider, { collection: theirs.CollectionKey }, {})).link.split("/").pop()!;
    const state = async () => ({
      shown: (await getCollection(outsider, theirs.CollectionKey))!.rows.map((r) => r.listing.ListingId).sort(),
      counted: (await listCollections(outsider)).find((c) => c.collection.CollectionKey === theirs.CollectionKey)!.listingCount,
      report: ((await collectionReport(outsider, theirs.CollectionKey, "agent")) as AgentReport).listings.length,
      linked: (await getSharedPage(token))!.listings.length,
      notes: (await getSharedPage(token))!.notes,
    });
    const both = { shown: [stays.ListingId, goes.ListingId].sort(), counted: 2, report: 2, linked: 2, notes: [] };
    expect(await state()).toEqual(both);

    await edit(goes, filed);
    expect(await state()).toEqual({ shown: [stays.ListingId], counted: 1, report: 1, linked: 1, notes: [] });
    // Adding it again adds nothing, as a key that is no listing's adds nothing.
    const fresh = await createCollection(outsider, `Confidence ${run} b`);
    expect(await addToCollection(outsider, fresh.CollectionKey, [goes.ListingKey, "00000000-0000-4000-8000-000000000000"])).toEqual({ added: 0 });

    // And back: opened to everyone, it is where it was.
    await edit(goes, { OsmlsSeenBy: "Everyone" });
    expect(await state()).toEqual(both);
  });

  it("is in no saved search's activity and no alert, including one already due", async () => {
    const saved = await createSavedSearch(outsider, `Confidence ${run} search`, criteria({ minPrice: 430000, maxPrice: 439000 }));
    const own = await createSavedSearch(colleague, `Confidence ${run} search`, criteria({ minPrice: 430000, maxPrice: 439000 }));
    const listing = await make({ ListPrice: "430000" });
    const activity = async () => {
      const now = (await getActivity(outsider, saved.SavedSearchKey))!;
      return [...now.matching, ...now.mayNoLongerMatch].map((l) => l.ListingId);
    };
    // New, and matching: they would be told.
    expect(await activity()).toEqual([listing.ListingId]);
    await setAlertFrequency(outsider, saved.SavedSearchKey, "daily");

    // Filed in confidence before the alert goes: a price change they would otherwise hear of, too.
    await edit(listing, { ...filed, ListPrice: "435000" });
    expect(await activity()).toEqual([]);
    const delivered: Mail[] = [];
    await sendDueAlerts({ send: async (mail: Mail) => void delivered.push(mail), now: new Date(Date.now() + 26 * 3600 * 1000) });
    for (const mail of delivered) {
      expect(mail.text).not.toContain(listing.ListingId);
      expect(mail.text).not.toContain(STREET);
    }
    // Its own brokerage, with the same search, is told.
    expect((await getActivity(colleague, own.SavedSearchKey))!.matching.map((l) => l.ListingId)).toEqual([listing.ListingId]);
  });

  it("goes from everything they could reach and comes back to all of it", async () => {
    const listing = await make({ ListPrice: "450000" });
    const photo = await addPhoto(agent, listing.ListingKey, png);
    const reach = async () => [
      (await getListing(listing.ListingKey, outsider)) != null,
      (await found(outsider, { listingId: listing.ListingId })).length === 1,
      (await getPhotoFor(sightOf(outsider), photo.MediaKey)) != null,
      (await listingReport(outsider, listing.ListingKey, "agent")) != null,
    ];
    expect(await reach()).toEqual([true, true, true, true]);
    await edit(listing, filed);
    expect(await reach()).toEqual([false, false, false, false]);
    await edit(listing, { OsmlsSeenBy: "Members only" });
    expect(await reach()).toEqual([true, true, true, true]);
  });
});

describe("a form opened before who sees a listing was changed", () => {
  // What a form sends back: everything it showed, with how the seller's instructions stood when it was opened.
  const formOf = (now: Property, changes: Record<string, unknown> = {}) => ({
    StandardStatus: now.StandardStatus, PropertyType: now.PropertyType, ListPrice: String(now.ListPrice), ListingContractDate: now.ListingContractDate,
    StreetNumber: now.StreetNumber, StreetName: now.StreetName, City: now.City, StateOrProvince: now.StateOrProvince, PostalCode: now.PostalCode,
    BedroomsTotal: String(now.BedroomsTotal), BathroomsTotalInteger: String(now.BathroomsTotalInteger), Latitude: String(now.Latitude), Longitude: String(now.Longitude),
    OsmlsSeenBy: now.OsmlsSeenBy, InternetAddressDisplayYN: now.InternetAddressDisplayYN ? "yes" : "no",
    OsmlsSeenByWas: now.OsmlsSeenBy, InternetAddressDisplayYNWas: now.InternetAddressDisplayYN ? "yes" : "no",
    ...changes,
  });
  const stored = async (listing: Property) => (await getListing(listing.ListingKey, staff))!.listing;

  it("cannot put a listing back before the public that was filed in confidence while it was open", async () => {
    const listing = await make({ ListPrice: "460000" });
    // The agent opens the form on a public listing.
    const opened = formOf(await stored(listing));
    // Meanwhile it is filed for the brokerage alone.
    await edit(listing, filed, colleague.OsmlsPositions.length ? colleague : agent);
    // The form is then saved for an unrelated price correction. It still says "Everyone", because that is what it showed.
    const refused = await refusal(updateListing(agent, listing.ListingKey, { ...opened, ListPrice: "461000" }));
    expect(refused.fieldErrors.OsmlsSeenBy).toMatch(/was changed after this form was opened: it is now "Listing brokerage only"\. Nothing was saved/);
    expect(await stored(listing)).toMatchObject({ OsmlsSeenBy: "Listing brokerage only", ListPrice: 460000 });
    // For an agent of another brokerage it never came back, at any point.
    expect(await getListing(listing.ListingKey, outsider)).toBeNull();
    // Opened again, the same correction is taken, and the listing stays in confidence.
    const again = await updateListing(agent, listing.ListingKey, formOf(await stored(listing), { ListPrice: "461000" }));
    expect(again.changedFields).toEqual(["ListPrice"]);
    expect(again.listing.OsmlsSeenBy).toBe("Listing brokerage only");
  });

  it("is the same for the address, for a listing kept to members, and for MLS staff", async () => {
    const listing = await make();
    const opened = formOf(await stored(listing));
    await edit(listing, { OsmlsSeenBy: "Members only", InternetAddressDisplayYN: "no" });
    const refused = await refusal(updateListing(agent, listing.ListingKey, { ...opened, PublicRemarks: "A correction" }));
    expect(Object.keys(refused.fieldErrors).sort()).toEqual(["InternetAddressDisplayYN", "OsmlsSeenBy"]);
    expect((await refusal(updateListing(staff, listing.ListingKey, { ...opened, PublicRemarks: "A correction" }, "As staff"))).fieldErrors).toHaveProperty("OsmlsSeenBy");
    expect(await stored(listing)).toMatchObject({ OsmlsSeenBy: "Members only", InternetAddressDisplayYN: false, PublicRemarks: null });
  });

  it("a save that does not say what its form showed cannot change who sees a listing, and one that changes nothing of it is taken", async () => {
    const listing = await make({ OsmlsSeenBy: "Members only" });
    const now = await stored(listing);
    const { OsmlsSeenByWas: _a, InternetAddressDisplayYNWas: _b, ...unsaid } = formOf(now);
    void [_a, _b];
    // An older form, or anything else that sends no "was": it may not open the listing up, or withhold its address.
    expect((await refusal(updateListing(agent, listing.ListingKey, { ...unsaid, OsmlsSeenBy: "Everyone" }))).fieldErrors).toHaveProperty("OsmlsSeenBy");
    expect((await refusal(updateListing(agent, listing.ListingKey, { ...unsaid, InternetAddressDisplayYN: "no" }))).fieldErrors).toHaveProperty("InternetAddressDisplayYN");
    // Saying what they already are, or nothing about them, changes nothing of them and is taken.
    expect((await updateListing(agent, listing.ListingKey, { ...unsaid, ListPrice: "501000" })).changedFields).toEqual(["ListPrice"]);
    const { OsmlsSeenBy: _c, InternetAddressDisplayYN: _d, ...silent } = unsaid;
    void [_c, _d];
    expect((await updateListing(agent, listing.ListingKey, { ...silent, ListPrice: "502000" })).listing.OsmlsSeenBy).toBe("Members only");
    // What the form showed must be how it stands: a made-up "was" changes nothing either.
    expect((await refusal(updateListing(agent, listing.ListingKey, { ...unsaid, OsmlsSeenBy: "Everyone", OsmlsSeenByWas: "Everyone" }))).fieldErrors).toHaveProperty("OsmlsSeenBy");
  });
});

describe("a hidden listing takes no room in a collection", () => {
  it("a collection showing one fewer than it can hold takes one more, and then says it is full", async () => {
    // As many listings as a collection holds, made at once.
    const template = await make();
    const { rows } = await db.execute(sql`
      insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate", "StreetNumber", "StreetName", "City", "StateOrProvince", "PostalCode",
        "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger", "ListAgentKey", "ListOfficeKey", "OsmlsBrokerageKey")
      select 'Active', 'Residential', 300000 + n, 300000 + n, '2026-01-05', n::text, ${`Capacity Rd ${run}`}, ${`Capacity${run}`}, 'WA', '96575', n::text || ' Capacity Rd', 3, 2, p."ListAgentKey", p."ListOfficeKey", p."OsmlsBrokerageKey"
      from "Property" p, generate_series(1, ${MAX_LISTINGS_PER_COLLECTION + 1}) n where p."ListingKey" = ${template.ListingKey}
      returning "ListingKey"`);
    const keys = rows.map((r) => String(r.ListingKey));
    const [spare, ...full] = keys;
    const made = await createCollection(outsider, `Confidence ${run} full`);
    expect(await addToCollection(outsider, made.CollectionKey, full)).toEqual({ added: MAX_LISTINGS_PER_COLLECTION });
    const counted = async () => (await listCollections(outsider)).find((c) => c.collection.CollectionKey === made.CollectionKey)!.listingCount;
    await expect(addToCollection(outsider, made.CollectionKey, [spare])).rejects.toThrow(`A collection can hold at most ${MAX_LISTINGS_PER_COLLECTION} listings.`);

    // One of them is filed for its brokerage alone. The collection shows one fewer, and has room for one.
    await db.execute(sql`update "Property" set "OsmlsSeenBy" = 'Listing brokerage only' where "ListingKey" = ${full[0]}`);
    expect([await counted(), (await getCollection(outsider, made.CollectionKey))!.rows.length]).toEqual([MAX_LISTINGS_PER_COLLECTION - 1, MAX_LISTINGS_PER_COLLECTION - 1]);
    expect(await addToCollection(outsider, made.CollectionKey, [spare])).toEqual({ added: 1 });
    expect(await counted()).toBe(MAX_LISTINGS_PER_COLLECTION);
    // Full as it is shown, it says so, as any full collection does.
    await expect(addToCollection(outsider, made.CollectionKey, [template.ListingKey])).rejects.toThrow(`A collection can hold at most ${MAX_LISTINGS_PER_COLLECTION} listings.`);
  }, 60_000);
});

describe("trying to change a listing that is not theirs to see", () => {
  it("answers exactly as trying to change one that does not exist", async () => {
    const hidden = await make(filed);
    const photo = await addPhoto(agent, hidden.ListingKey, png);
    const document = await addDocument(agent, hidden.ListingKey, { bytes: pdf, name: "Open to all members.pdf", permission: "Private" });
    const NONE = "00000000-0000-4000-8000-000000000000";
    const answer = async (attempt: () => Promise<unknown>) => (await refusal(attempt())).message;
    const form = fields({ StreetNumber: hidden.StreetNumber, ListPrice: "1" });
    // Each attempt on the hidden listing, beside the same attempt on a key that is nothing's.
    const attempts: [string, (listing: string, photoKey: string, documentKey: string) => Promise<unknown>][] = [
      ["change it", (l) => updateListing(outsider, l, form)],
      ["add a photo", (l) => addPhoto(outsider, l, png)],
      ["remove its photo", (_l, p) => removePhoto(outsider, p)],
      ["put its photos in order", (l, p) => orderPhotos(outsider, l, [p], [[p]])],
      ["add a document", (l) => addDocument(outsider, l, { bytes: pdf, name: "Theirs.pdf", permission: "Private" })],
      ["replace its document", (_l, _p, d) => replaceDocument(outsider, d, pdf)],
      ["rename its document", (_l, _p, d) => updateDocument(outsider, d, { name: "Renamed.pdf", permission: "Private" })],
      ["remove its document", (_l, _p, d) => removeDocument(outsider, d)],
      ["flag it", (l) => raiseFlag(outsider, l, { category: "Other", description: "Trying" })],
      ["reassign it", (l) => reassignListing(outsider, l, colleague.MemberKey, "Trying")],
    ];
    for (const [what, attempt] of attempts) {
      expect(await answer(() => attempt(hidden.ListingKey, photo.MediaKey, document.MediaKey)), what).toBe(await answer(() => attempt(NONE, NONE, NONE)));
    }
    // Nothing was changed by any of it.
    const after = (await getListing(hidden.ListingKey, staff))!;
    expect([after.listing.ListPrice, after.photos.length, after.documents.length]).toEqual([hidden.ListPrice, 1, 1]);
    // Where the listing can be seen and is simply not theirs, they are told so, as before.
    const open = await make();
    expect(await answer(() => updateListing(outsider, open.ListingKey, fields({ StreetNumber: open.StreetNumber })))).toMatch(/^Only the listing agent/);
  });
});

describe("an import is held to the same rule", () => {
  const HEADER = ["SourceListingId", "ListAgentMlsId", "StandardStatus", "PropertyType", "ListPrice", "ListingContractDate", "ExpirationDate", "StreetNumber", "StreetName", "City", "StateOrProvince", "PostalCode", "BedroomsTotal", "BathroomsTotalInteger", "OsmlsSeenBy", "OsmlsSellerSignedInstruction"];
  let n = 0;
  const line = (seenBy: string, signed: string) =>
    [`CONF-${run}-${++n}`, agent.MemberMlsId, "Active", "Residential", "450000", "2026-01-01", "2999-12-31", String(n), `Imported Quietly ${run}`, CITY, "WA", "96573", "3", "2", seenBy, signed].join(",");
  const upload = (lines: string[]) => previewImport(staff, { fileName: "confidential.csv", sourceName: `Confidence ${run}`, text: [HEADER.join(","), ...lines].join("\r\n") });
  const rowsOf = async (key: string) => (await getImport(staff, key))!.rows.map((r) => [r.Outcome, r.Reasons.join(" ")] as const);
  const importedCount = async () => Number((await db.execute(sql`select count(*)::int as n from "Property" where "StreetName" = ${`Imported Quietly ${run}`}`)).rows[0].n);

  it("a file cannot file a listing in confidence without the seller's confirmation, or where the MLS does not take them", async () => {
    // The setting is on. One row confirms, one does not, one says no.
    const preview = await upload([line("Listing brokerage only", "yes"), line("Listing brokerage only", ""), line("Listing brokerage only", "no"), line("Members only", "")]);
    const rows = await rowsOf(preview.ImportKey);
    expect(rows.map((r) => r[0])).toEqual(["Accepted", "Refused", "Refused", "Accepted"]);
    expect(rows[1][1]).toMatch(/OsmlsSellerSignedInstruction: Confirm that the seller has signed/);
    expect(await commitImport(staff, preview.ImportKey)).toEqual({ created: 2, stale: false });
    const made = (await db.execute(sql`select "OsmlsSeenBy" from "Property" where "StreetName" = ${`Imported Quietly ${run}`} order by "StreetNumber"::int`)).rows.map((r) => r.OsmlsSeenBy);
    expect(made).toEqual(["Listing brokerage only", "Members only"]);
    // What it made is hidden as any other is.
    expect(await found(outsider, { address: `Imported Quietly ${run}` })).toHaveLength(1);
    expect(await found(colleague, { address: `Imported Quietly ${run}` })).toHaveLength(2);
  });

  it("and not at all where the MLS does not take them, including a file previewed while it did", async () => {
    const before = await importedCount();
    const previewed = await upload([line("Listing brokerage only", "yes")]);
    expect((await rowsOf(previewed.ImportKey))[0][0]).toBe("Accepted");
    await allow("no");
    try {
      // Previewed while it was taken, committed after it was not: nothing is created, and the preview says why.
      expect(await commitImport(staff, previewed.ImportKey)).toEqual({ created: 0, stale: true });
      expect((await rowsOf(previewed.ImportKey))[0]).toEqual(["Refused", expect.stringMatching(/OsmlsSeenBy: This MLS does not take listings filed for the listing brokerage only\./)]);
      const refused = await upload([line("Listing brokerage only", "yes")]);
      expect((await rowsOf(refused.ImportKey))[0][0]).toBe("Refused");
      await expect(commitImport(staff, refused.ImportKey)).rejects.toThrow("No row of this file was accepted");
      expect(await importedCount()).toBe(before);
    } finally {
      await allow("yes");
    }
  });
});

describe("a draft filed for its brokerage alone", () => {
  it("says at its review what publishing would refuse", async () => {
    const draft = async (answers: Record<string, unknown>) => {
      const key = randomUUID();
      const all = { ...fields(answers) } as Record<string, unknown>;
      delete all.StandardStatus;
      await saveDraft(agent, key, Object.fromEntries(Object.entries(all).map(([k, now]) => [k, { was: [""], now: String(now) }])), false);
      return (await reviewDraft(agent, key))!;
    };
    expect((await draft({ OsmlsSeenBy: "Listing brokerage only" })).problems).toEqual([{ name: "OsmlsSellerSignedInstruction", label: "The seller has signed that instruction", message: expect.stringMatching(/^Confirm that the seller has signed/) }]);
    const ready = await draft(filed);
    expect(ready.problems).toEqual([]);
    await allow("no");
    try {
      expect((await draft(filed)).problems).toEqual([{ name: "OsmlsSeenBy", label: "Seen by", message: "This MLS does not take listings filed for the listing brokerage only." }]);
    } finally {
      await allow("yes");
    }
  });
});
