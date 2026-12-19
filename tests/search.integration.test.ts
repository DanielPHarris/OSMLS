/*
 * What a search finds beyond its first page: the one box, totals, reading on,
 * listings that left one question blank, places on the map, and periods that
 * move with the day. Against the test database.
 */
import { asc, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { fieldDefinition, member, property, savedSearch, type Member } from "../src/db/schema";
import { getActivity } from "../src/lib/activity";
import { searchExport } from "../src/lib/exports";
import { listFieldDefinitions, loadFieldDefinitions } from "../src/lib/field-definitions";
import { countUnanswered, createListing, searchListings, searchPins, updateListing, type SearchOptions } from "../src/lib/listings";
import { createSavedSearch, openSavedSearch } from "../src/lib/saved-work";
import { DEFAULT_CRITERIA, criteriaToFilters, type SearchCriteria } from "../src/lib/search-criteria";
import type { FieldDefinition } from "../src/lib/listing-fields";

let agent: Member;
let definitions: FieldDefinition[];
const CITY = "Port Searchley";
const input = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-15", ExpirationDate: "2999-12-31",
  StreetNumber: "1", StreetName: "Finder Ave", City: CITY, StateOrProvince: "WA", PostalCode: "98997",
  BedroomsTotal: "3", BathroomsTotalInteger: "2", ...changes,
});
const make = (StreetNumber: string, changes: Record<string, unknown> = {}) => createListing(agent, input({ StreetNumber, ...changes }));
const filters = (changes: Partial<SearchCriteria>) => criteriaToFilters({ ...DEFAULT_CRITERIA, city: CITY, statuses: [], ...changes }, agent);
const numbers = (rows: { listing: { StreetNumber: string } }[]) => rows.map((r) => r.listing.StreetNumber).sort();
const found = async (changes: Partial<SearchCriteria>, options: SearchOptions = {}) => numbers((await searchListings(filters(changes), options)).rows);
const blank = async (changes: Partial<SearchCriteria>) => {
  const { rows, total } = await searchListings(filters(changes), { unanswered: definitions });
  const counted = await countUnanswered(filters(changes), definitions);
  // The count and the list are two questions to the database, and must agree.
  expect([total, rows.length]).toEqual([counted.total, counted.total]);
  return { rows: Object.fromEntries(rows.map((r) => [r.listing.StreetNumber, r.unanswered])), questions: counted.questions };
};

beforeAll(async () => {
  agent = (await db.select().from(member).where(eq(member.MemberMlsId, "AG1001")))[0];
  await loadFieldDefinitions([
    { name: "TestPoolYN", label: "Test pool", kind: "boolean", propertyTypes: ["Residential"] },
    { name: "TestOldYN", label: "Test old", kind: "boolean", propertyTypes: ["Residential"], retired: true },
  ]);
  definitions = await listFieldDefinitions();
});
beforeEach(() => db.update(property).set({ City: "Elsewhere", UnparsedAddress: "moved" }).where(eq(property.City, CITY)));
afterAll(async () => {
  await db.update(property).set({ OsmlsLocalFields: {} }).where(like(property.StreetName, "Finder%"));
  await db.delete(savedSearch).where(like(savedSearch.SavedSearchName, "Searchley %"));
  await db.delete(fieldDefinition).where(like(fieldDefinition.FieldName, "Test%"));
  await pool.end();
});

describe("the one box", () => {
  it("finds an address, city, ZIP code or listing number, each word from its beginning", async () => {
    const twelve = await make("12", { StreetName: "Finder Oak St", UnitNumber: "4B" });
    await make("312", { StreetName: "Finder Oakley Rd", PostalCode: "98996" });
    const look = (text: string) => found({ text });
    expect(await look("12 oak")).toEqual(["12"]);
    expect(await look("oak 12, port searchley")).toEqual(["12"]);
    expect(await look("oak")).toEqual(["12", "312"]);
    expect(await look("SEARCHLEY")).toEqual(["12", "312"]);
    expect(await look("98996")).toEqual(["312"]);
    expect(await look("#4b")).toEqual(["12"]);
    expect(await look("12 oak 98996")).toEqual([]);
    for (const id of [twelve.ListingId, twelve.ListingId.toLowerCase(), twelve.ListingId.replace(/^\D+/, "")]) expect(await look(id), id).toEqual(["12"]);
    // Characters with a meaning in a pattern are only characters.
    for (const odd of ["o.k", "oak|rd", "(oak", "o%k", "o_k", "oak\\", "[a-z]"]) expect((await look(odd)).length, odd).toBeLessThanOrEqual(2);
    expect(await look("o.k")).toEqual([]);
    expect(await look("o%k")).toEqual([]);
  });
});

describe("ranges", () => {
  it("has both ends for rooms, living area, lot size and year built, and leaves out what is blank", async () => {
    await make("1", { LivingArea: "1500", LotSizeAcres: "0.25", YearBuilt: "1990" });
    await make("2", { BedroomsTotal: "5", BathroomsTotalInteger: "4", LivingArea: "3000", LotSizeAcres: "2", YearBuilt: "2020" });
    await make("3");
    expect(await found({ maxBeds: 4 })).toEqual(["1", "3"]);
    expect(await found({ minBeds: 4, maxBeds: 5 })).toEqual(["2"]);
    expect(await found({ maxBaths: 2 })).toEqual(["1", "3"]);
    expect(await found({ minLivingArea: 1500 })).toEqual(["1", "2"]);
    expect(await found({ maxLivingArea: 1499 })).toEqual([]);
    expect(await found({ minLotSizeAcres: 0.25, maxLotSizeAcres: 0.25 })).toEqual(["1"]);
    expect(await found({ minYearBuilt: 1991 })).toEqual(["2"]);
    // A part of a room is a question with an answer, and not an error.
    expect(await found({ minBeds: 3.5 })).toEqual(["2"]);
  });
});

describe("everything found", () => {
  it("counts it all, reads on without repeating or missing any, and puts it all on the map", async () => {
    for (let i = 1; i <= 7; i++) await make(String(i), i === 7 ? {} : { Latitude: "47.5", Longitude: String(-122 - i / 10) });
    const first = await searchListings(filters({}), { limit: 3 });
    expect(first).toMatchObject({ total: 7, truncated: true, withoutLocation: 1 });
    const rest = [await searchListings(filters({}), { limit: 3, offset: 3 }), await searchListings(filters({}), { limit: 3, offset: 6 })];
    expect(rest.map((r) => [r.rows.length, r.truncated])).toEqual([[3, true], [1, false]]);
    expect(numbers([first, ...rest].flatMap((r) => r.rows))).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(await searchPins(filters({}))).toHaveLength(6);
    const area = { bounds: "-122.35,47,-122,48" };
    expect(await searchListings(filters(area))).toMatchObject({ total: 3, withoutLocation: 1, truncated: false });
    const pins = await searchPins(filters(area));
    expect(pins.map((p) => p.longitude).sort()).toEqual([-122.1, -122.2, -122.3]);
    expect(Object.keys(pins[0]).sort()).toEqual(["id", "key", "latitude", "longitude", "price"]);
  });
});

describe("one question left blank", () => {
  it("is found apart from the matches, with the question it left", async () => {
    await make("1", { TestPoolYN: "yes", GarageSpaces: "2", LivingArea: "2000" });
    await make("2", { GarageSpaces: "2", LivingArea: "2000" });
    await make("3", { TestPoolYN: "yes", LivingArea: "2000" });
    await make("4", { TestPoolYN: "yes", GarageSpaces: "2" });
    // Two blanks; a blank and a wrong answer; every answer but the price.
    await make("5", { LivingArea: "2000" });
    await make("6", { TestPoolYN: "no", LivingArea: "2000" });
    await make("7", { GarageSpaces: "2", LivingArea: "2000", ListPrice: "900000" });
    const asked = { maxPrice: 600000, minLivingArea: 1800, fields: { TestPoolYN: { is: true }, GarageSpaces: { min: 2 } } };
    expect(await found(asked)).toEqual(["1"]);
    expect(await blank(asked)).toEqual({
      rows: { 2: "Test pool", 3: "Garage spaces", 4: "Living area" },
      questions: ["Garage spaces", "Living area", "Test pool"].map((label) => ({ label, listings: 1 })),
    });
    // With one question, every listing that left it blank, however many.
    expect((await blank({ fields: { TestPoolYN: { is: false } } })).questions).toEqual([{ label: "Test pool", listings: 3 }]);
    expect(await blank({ maxPrice: 600000 })).toEqual({ rows: {}, questions: [] });
  });

  it("is never a question the listing was not asked", async () => {
    const land = { PropertyType: "Land", BedroomsTotal: "", BathroomsTotalInteger: "" };
    await make("1", land);
    await make("2");
    await make("3", { PropertyType: "Commercial Sale" });
    expect((await blank({ fields: { TestPoolYN: { is: true } } })).rows).toEqual({ 2: "Test pool" });
    expect((await blank({ minLivingArea: 1000 })).rows).toEqual({ 2: "Living area", 3: "Living area" });
    expect((await blank({ minYearBuilt: 1990 })).rows).toEqual({ 2: "Year built", 3: "Year built" });
    expect((await blank({ minLotSizeAcres: 1 })).rows).toEqual({ 1: "Lot size", 2: "Lot size", 3: "Lot size" });
    // Land has no bedrooms to have left out.
    expect((await blank({ minBeds: 1 })).rows).toEqual({});
    // A field no longer asked cannot be answered now.
    expect((await blank({ fields: { TestOldYN: { is: true } } })).rows).toEqual({});
  });

  it("counts dues as one question, answered by saying there is no association", async () => {
    await make("1", { AssociationYN: "no" });
    await make("2", { AssociationYN: "yes", AssociationFee: "90", AssociationFeeFrequency: "Monthly" });
    await make("3", { AssociationYN: "yes" });
    await make("4");
    await make("5", { AssociationYN: "yes", AssociationFee: "400", AssociationFeeFrequency: "Monthly" });
    expect(await found({ maxMonthlyDues: 100 })).toEqual(["1", "2"]);
    expect((await blank({ maxMonthlyDues: 100 })).rows).toEqual({ 3: "Association dues", 4: "Association dues" });
  });

  it("is not a match anywhere else: not in a saved search's activity, and not in a file", async () => {
    const saved = await createSavedSearch(agent, "Searchley pool", { ...DEFAULT_CRITERIA, city: CITY, statuses: [], fields: { TestPoolYN: { is: true } } });
    await make("1");
    const yes = await make("2", { TestPoolYN: "yes" });
    expect((await getActivity(agent, saved.SavedSearchKey))!.matching.map((l) => l.ListingKey)).toEqual([yes.ListingKey]);
    expect((await searchExport(agent, (await openSavedSearch(agent, saved.SavedSearchKey))!.criteria, "agent"))!.listings).toBe(1);
  });
});

describe("a period that moves with the day", () => {
  const sold = (n: string, CloseDate: string) => make(n, { StandardStatus: "Active" }).then(async (l) => {
    await updateListing(agent, l.ListingKey, input({ StreetNumber: n, StandardStatus: "Pending" }));
    await updateListing(agent, l.ListingKey, input({ StreetNumber: n, StandardStatus: "Closed", OsmlsBuyerRepresentation: "No agent", ClosePrice: "490000", CloseDate }));
  });

  it("means the days before the search is run, where typed dates stay as typed", async () => {
    await sold("1", "2026-03-01");
    await sold("2", "2026-05-01");
    await make("3");
    const saved = await createSavedSearch(agent, "Searchley sold", { ...DEFAULT_CRITERIA, city: CITY, statuses: ["Closed"], closedWithin: "90d" });
    const fixed = await createSavedSearch(agent, "Searchley dates", { ...DEFAULT_CRITERIA, city: CITY, statuses: ["Closed"], closedFrom: "2026-02-01", closedTo: "2026-03-31" });
    const run = async (key: string, asOf: string) =>
      numbers((await searchListings(criteriaToFilters((await openSavedSearch(agent, key))!.criteria, agent), { asOf: new Date(asOf) })).rows);
    // Noon where the MLS is. 1 March to 29 May is 90 dates, both ends counted.
    expect(await run(saved.SavedSearchKey, "2026-05-29T19:00:00Z")).toEqual(["1", "2"]);
    expect(await run(saved.SavedSearchKey, "2026-05-30T19:00:00Z")).toEqual(["2"]);
    // Still 29 May where the MLS is, though the next day in UTC.
    expect(await run(saved.SavedSearchKey, "2026-05-30T05:00:00Z")).toEqual(["1", "2"]);
    expect(await run(saved.SavedSearchKey, "2026-12-15T19:00:00Z")).toEqual([]);
    expect(await run(fixed.SavedSearchKey, "2026-05-30T19:00:00Z")).toEqual(["1"]);
    expect(await run(fixed.SavedSearchKey, "2026-12-15T19:00:00Z")).toEqual(["1"]);
  });

  it("is exactly as long as it says, today included and tomorrow not", async () => {
    await sold("1", "2026-05-01");
    const on = async (closedWithin: SearchCriteria["closedWithin"], day: string) => (await found({ closedWithin }, { asOf: new Date(`${day}T19:00:00Z`) })).length;
    for (const [period, last, after] of [["30d", "2026-05-30", "2026-05-31"], ["90d", "2026-07-29", "2026-07-30"], ["6m", "2026-10-31", "2026-11-01"], ["12m", "2027-04-30", "2027-05-01"]] as const)
      expect([await on(period, "2026-04-30"), await on(period, "2026-05-01"), await on(period, last), await on(period, after)], period).toEqual([0, 1, 1, 0]);
  });

  it("works for activity too, which reads the day from the database", async () => {
    const saved = await createSavedSearch(agent, "Searchley activity", { ...DEFAULT_CRITERIA, city: CITY, statuses: ["Closed"], closedWithin: "30d" });
    const day = (back: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(Date.now() - back * 86_400_000));
    const long = input({ ListingContractDate: "2020-01-01" });
    for (const [n, back] of [["1", 5], ["2", 60]] as const) {
      const l = await createListing(agent, { ...long, StreetNumber: n });
      await updateListing(agent, l.ListingKey, { ...long, StreetNumber: n, StandardStatus: "Pending" });
      await updateListing(agent, l.ListingKey, { ...long, StreetNumber: n, StandardStatus: "Closed", OsmlsBuyerRepresentation: "No agent", ClosePrice: "1", CloseDate: day(back) });
    }
    const keys = await db.select({ n: property.StreetNumber, key: property.ListingKey }).from(property).where(eq(property.City, CITY)).orderBy(asc(property.StreetNumber));
    expect((await getActivity(agent, saved.SavedSearchKey))!.matching.map((l) => l.ListingKey)).toEqual([keys[0].key]);
  });
});
