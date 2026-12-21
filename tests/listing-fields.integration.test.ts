/*
 * Described listing fields against the test database: entry, history, search,
 * saved searches, and loading descriptions. The fields named Test* are added
 * by these tests and removed at the end.
 */
import { EVERYTHING } from "../src/lib/access";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { asc, eq, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { dataConsumer, dataRequest, fieldDefinition, historyTransactional, member, property, savedSearch, type Member } from "../src/db/schema";
import { GET as feed } from "../src/app/api/reso/[[...path]]/route";
import { createDataConsumer } from "../src/lib/data-exchange";
import { getActivity } from "../src/lib/activity";
import { searchExport, toCsv } from "../src/lib/exports";
import { listFieldDefinitions, loadFieldDefinitions } from "../src/lib/field-definitions";
import { answersOf } from "../src/lib/listing-fields";
import { defaultComparableCriteria, findComparables } from "../src/lib/market-research";
import { monthlyDues, monthlyDuesSql } from "../src/lib/rules/field-relations";
import { ListingError, createListing, mlsDate, searchListings, updateListing } from "../src/lib/listings";
import { listingReport } from "../src/lib/reports";
import { createSavedSearch, openSavedSearch } from "../src/lib/saved-work";
import { DEFAULT_CRITERIA, criteriaToFilters, type SearchCriteria } from "../src/lib/search-criteria";

let agent: Member;
let staff: Member;
const CITY = "Fieldsborough";
const input = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-15", ExpirationDate: "2999-12-31",
  StreetNumber: "1", StreetName: "Described Way", City: CITY, StateOrProvince: "WA", PostalCode: "98999",
  BedroomsTotal: "3", BathroomsTotalInteger: "2", ...changes,
});
const historyOf = (key: string) =>
  db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, key)).orderBy(asc(historyTransactional.OsmlsSequence));
const criteria = (changes: Partial<SearchCriteria>): SearchCriteria => ({ ...DEFAULT_CRITERIA, city: CITY, statuses: [], ...changes });
const found = async (changes: Partial<SearchCriteria>) =>
  (await searchListings(criteriaToFilters(criteria(changes), agent))).rows.map((r) => r.listing.StreetNumber).sort();
const failure = (work: Promise<unknown>) => work.then(() => { throw new Error("It was accepted."); }, (e) => e as ListingError);

beforeAll(async () => {
  const members = await db.select().from(member);
  agent = members.find((m) => m.MemberMlsId === "AG1001")!;
  staff = members.find((m) => m.MemberMlsId === "ST0001")!;
});
beforeEach(() => db.update(property).set({ City: "Elsewhere" }).where(eq(property.City, CITY)));
afterAll(async () => {
  await db.update(property).set({ OsmlsLocalFields: {} }).where(eq(property.StreetName, "Described Way"));
  await db.delete(savedSearch).where(like(savedSearch.SavedSearchName, "Described %"));
  for (const { ConsumerKey } of await db.select().from(dataConsumer).where(like(dataConsumer.ConsumerName, "Described %"))) {
    await db.delete(dataRequest).where(eq(dataRequest.ConsumerKey, ConsumerKey));
    await db.delete(dataConsumer).where(eq(dataConsumer.ConsumerKey, ConsumerKey));
  }
  await db.delete(fieldDefinition).where(like(fieldDefinition.FieldName, "Test%"));
  await pool.end();
});

describe("entering and changing answers", () => {
  it("comes with its first fields, asked of the types they suit", async () => {
    // Left out: fields added by these tests, and by the browser tests if they ran on this database.
    expect((await listFieldDefinitions()).filter((d) => !/^(Test|PoolPrivateYN)/.test(d.name))).toMatchObject([
      { name: "Stories", kind: "number", increment: 1, propertyTypes: ["Residential"] },
      { name: "GarageSpaces", kind: "number", increment: 0.5, propertyTypes: ["Residential"] },
      ...["BathroomsFull", "BathroomsThreeQuarter", "BathroomsHalf", "BathroomsOneQuarter"].map((name) => ({ name, kind: "number", increment: 1, propertyTypes: ["Residential"], searchable: true })),
      { name: "AssociationYN", kind: "boolean", propertyTypes: ["Residential", "Land"], searchable: true },
      ...["AssociationFee", "AssociationFeeFrequency", "AssociationFee2", "AssociationFee2Frequency"].map((name) => ({ name, propertyTypes: ["Residential", "Land"], searchable: false })),
    ]);
  });

  it("stores what was answered, and records each later change in history", async () => {
    const made = await createListing(agent, input({ GarageSpaces: "0", Stories: "" }));
    expect(answersOf(made)).toEqual({ GarageSpaces: 0 });
    const { listing, changedFields } = await updateListing(agent, made.ListingKey, input({ GarageSpaces: "", Stories: "2", ListPrice: "490000" }));
    expect(answersOf(listing)).toEqual({ Stories: 2 });
    expect(changedFields.sort()).toEqual(["GarageSpaces", "ListPrice", "Stories"]);
    expect((await historyOf(made.ListingKey)).filter((h) => ["GarageSpaces", "Stories"].includes(h.FieldName))).toMatchObject([
      { FieldName: "GarageSpaces", PreviousValue: "0", NewValue: null, ChangedByMemberID: "AG1001" },
      { FieldName: "Stories", PreviousValue: null, NewValue: "2" },
    ]);
    // Saving the same answers again changes nothing.
    expect((await updateListing(agent, made.ListingKey, input({ GarageSpaces: "", Stories: "2", ListPrice: "490000" }))).changedFields).toEqual([]);
  });

  it("reports a wrong answer together with everything else that is wrong, and saves nothing", async () => {
    const entry = await failure(createListing(agent, input({ GarageSpaces: "two", City: "" })));
    expect(Object.keys(entry.fieldErrors).sort()).toEqual(["City", "GarageSpaces"]);
    const made = await createListing(agent, input());
    const edit = await failure(updateListing(agent, made.ListingKey, input({ GarageSpaces: "-1", ListPrice: "0" })));
    expect(Object.keys(edit.fieldErrors).sort()).toEqual(["GarageSpaces", "ListPrice"]);
    expect(await historyOf(made.ListingKey)).toHaveLength(2);
  });

  it("does not ask land, and records what is removed when a home becomes land", async () => {
    expect((await failure(createListing(agent, input({ PropertyType: "Land", GarageSpaces: "2" })))).fieldErrors.GarageSpaces).toMatch(/does not apply to Land/);
    const home = await createListing(agent, input({ GarageSpaces: "2" }));
    const { listing } = await updateListing(agent, home.ListingKey, input({ PropertyType: "Land" }));
    expect(answersOf(listing)).toEqual({});
    expect((await historyOf(home.ListingKey)).find((h) => h.FieldName === "GarageSpaces")).toMatchObject({ PreviousValue: "2", NewValue: null });
  });

  it("keeps answers when a save does not mention them, as from a form opened earlier", async () => {
    const made = await createListing(agent, input({ GarageSpaces: "2" }));
    const { listing } = await updateListing(agent, made.ListingKey, input({ ListPrice: "480000" }));
    expect(answersOf(listing)).toEqual({ GarageSpaces: 2 });
  });

  it("needs a staff member's reason like any other change", async () => {
    const made = await createListing(agent, input());
    await expect(updateListing(staff, made.ListingKey, input({ Stories: "1" }))).rejects.toThrow(/needs a reason/);
    await updateListing(staff, made.ListingKey, input({ Stories: "1" }), "Agent called");
    expect((await historyOf(made.ListingKey)).at(-1)).toMatchObject({ FieldName: "Stories", OsmlsStaffCorrection: true, OsmlsCorrectionReason: "Agent called" });
  });

  it("loses neither of two changes made at once to different answers", async () => {
    const made = await createListing(agent, input());
    await Promise.all([updateListing(agent, made.ListingKey, input({ Stories: "2" })), updateListing(agent, made.ListingKey, input({ GarageSpaces: "3" }))]);
    const [now] = await db.select().from(property).where(eq(property.ListingKey, made.ListingKey));
    expect(answersOf(now)).toEqual({ Stories: 2, GarageSpaces: 3 });
  });
});

describe("searching", () => {
  it("searches by property type and by an answer, and leaves out listings that did not answer", async () => {
    await createListing(agent, input({ StreetNumber: "10", GarageSpaces: "0" }));
    await createListing(agent, input({ StreetNumber: "11", GarageSpaces: "3", Stories: "1" }));
    await createListing(agent, input({ StreetNumber: "12" }));
    await createListing(agent, input({ StreetNumber: "13", PropertyType: "Land", BedroomsTotal: "0", BathroomsTotalInteger: "0" }));
    expect(await found({})).toEqual(["10", "11", "12", "13"]);
    expect(await found({ propertyTypes: ["Land"] })).toEqual(["13"]);
    expect(await found({ propertyTypes: ["Land", "Residential"] })).toEqual(["10", "11", "12", "13"]);
    expect(await found({ fields: { GarageSpaces: { min: 0 } } })).toEqual(["10", "11"]);
    expect(await found({ fields: { GarageSpaces: { max: 2 } } })).toEqual(["10"]);
    await createListing(agent, input({ StreetNumber: "14", GarageSpaces: "2.5" }));
    expect(await found({ fields: { GarageSpaces: { min: 2.5 } } })).toEqual(["11", "14"]);
    expect(await found({ fields: { GarageSpaces: { min: 2, max: 2.5 } } })).toEqual(["14"]);
    expect(await found({ fields: { GarageSpaces: { min: 2 }, Stories: { max: 1 } } })).toEqual(["11"]);
    expect(await found({ fields: { GarageSpaces: { min: 2 } }, propertyTypes: ["Land"] })).toEqual([]);
  });

  it("gives every kind of field its search", async () => {
    await loadFieldDefinitions([
      { name: "TestFee", label: "Test fee", kind: "amount", minimum: 0, propertyTypes: ["Residential"] },
      { name: "TestYN", label: "Test yes or no", kind: "boolean", propertyTypes: ["Residential"] },
      { name: "TestView", label: "Test view", kind: "choice", choices: ["Lake", "City"], propertyTypes: ["Residential"] },
    ]);
    await createListing(agent, input({ StreetNumber: "20", TestFee: "85.50", TestYN: "yes", TestView: "Lake" }));
    await createListing(agent, input({ StreetNumber: "21", TestFee: "200", TestYN: "no", TestView: "City" }));
    await createListing(agent, input({ StreetNumber: "22" }));
    expect(await found({ fields: { TestFee: { max: 85.5 } } })).toEqual(["20"]);
    expect(await found({ fields: { TestYN: { is: true } } })).toEqual(["20"]);
    expect(await found({ fields: { TestYN: { is: false } } })).toEqual(["21"]);
    expect(await found({ fields: { TestView: { is: "City" } } })).toEqual(["21"]);
  });

  it("gives a saved search's activity the same conditions", async () => {
    const saved = await createSavedSearch(agent, "Described activity", criteria({ fields: { GarageSpaces: { min: 2 } } }));
    expect(saved.SearchQueryHumanReadable).toContain("garage spaces: 2 or more");
    await createListing(agent, input({ StreetNumber: "30", GarageSpaces: "2" }));
    await createListing(agent, input({ StreetNumber: "31", GarageSpaces: "1" }));
    await createListing(agent, input({ StreetNumber: "32" }));
    const activity = await getActivity(agent, saved.SavedSearchKey);
    expect(activity!.matching.map((l) => l.UnparsedAddress.split(" ")[0])).toEqual(["30"]);
    expect(activity!.retired).toEqual([]);
  });
});

describe("bathrooms by type and association dues", () => {
  it("refuses a breakdown that cannot be right, on entry and when only the total changes", async () => {
    expect((await failure(createListing(agent, input({ BathroomsFull: "3" })))).fieldErrors.BathroomsTotalInteger).toMatch(/more than the total of 2/);
    const made = await createListing(agent, input({ BathroomsFull: "2" }));
    expect((await failure(updateListing(agent, made.ListingKey, input({ BathroomsTotalInteger: "1" })))).fieldErrors.BathroomsTotalInteger).toMatch(/more than the total of 1/);
  });

  it("searches dues by the month, however they are paid, and leaves out what is not known", async () => {
    const listed: [string, Record<string, string>][] = [
      ["1", { AssociationYN: "no" }],
      ["2", { AssociationYN: "yes", AssociationFee: "0" }],
      ["3", { AssociationYN: "yes", AssociationFee: "100", AssociationFeeFrequency: "Monthly" }],
      ["4", { AssociationYN: "yes", AssociationFee: "100", AssociationFeeFrequency: "Monthly", AssociationFee2: "300", AssociationFee2Frequency: "Quarterly" }],
      ["5", { AssociationYN: "yes" }],
      ["6", {}],
      ["7", { AssociationFee: "1000", AssociationFeeFrequency: "Annually" }],
    ];
    for (const [StreetNumber, answers] of listed) await createListing(agent, input({ StreetNumber, ...answers }));
    await createListing(agent, input({ StreetNumber: "8", PropertyType: "Land", BedroomsTotal: "", BathroomsTotalInteger: "", AssociationFee: "600", AssociationFeeFrequency: "Semi-Annually" }));
    expect(await found({ maxMonthlyDues: 0 })).toEqual(["1", "2"]);
    expect(await found({ maxMonthlyDues: 150 })).toEqual(["1", "2", "3", "7", "8"]);
    expect(await found({ minMonthlyDues: 200, maxMonthlyDues: 200 })).toEqual(["4"]);
    // To the cent, as shown on the listing.
    expect(await found({ minMonthlyDues: 83.33, maxMonthlyDues: 83.33 })).toEqual(["7"]);
    expect(await found({ minMonthlyDues: 0 })).toEqual(["1", "2", "3", "4", "7", "8"]);
  });

  it("works out the same figure in the database as on the page", async () => {
    expect(await found({ maxMonthlyDues: 100.16 })).toEqual([]);
    const half = await createListing(agent, input({ StreetNumber: "90", AssociationFee: "1201.86", AssociationFeeFrequency: "Annually" }));
    expect(monthlyDues(half)).toBe(100.16);
    expect(await found({ minMonthlyDues: 100.16, maxMonthlyDues: 100.16 })).toEqual(["90"]);
    expect(await found({ maxMonthlyDues: 100.15 })).toEqual([]);

    const amounts = [0, 0.01, 0.05, 1, 33.33, 99.99, 100, 250.5, 1000];
    const often = ["Monthly", "Quarterly", "Semi-Annually", "Annually", "Weekly"];
    const cases = amounts.flatMap((a, i) => often.map((f, j) => ({ AssociationFee: a, AssociationFeeFrequency: f, ...(i % 2 ? { AssociationFee2: amounts[(i + j) % amounts.length], AssociationFee2Frequency: often[(i + j) % often.length] } : {}) })));
    const made = await createListing(agent, input({ StreetNumber: "9" }));
    for (const answers of cases) {
      await db.update(property).set({ OsmlsLocalFields: answers }).where(eq(property.ListingKey, made.ListingKey));
      const [{ dues }] = await db.select({ dues: monthlyDuesSql() }).from(property).where(eq(property.ListingKey, made.ListingKey));
      expect(dues === null ? null : Number(dues), JSON.stringify(answers)).toBe(monthlyDues({ OsmlsLocalFields: answers }));
    }

    // Every amount in cents from $1,200.00 to $1,202.39, each way of paying, alone and with a second fee: ties included.
    const pairs = await db.execute(sql`
      select answers as "OsmlsLocalFields", ${monthlyDuesSql()} as dues
      from generate_series(120000, 120239) cents
      cross join unnest(array['Monthly', 'Quarterly', 'Semi-Annually', 'Annually']) paid
      cross join unnest(array[null, 'Quarterly', 'Annually']) paid2
      cross join lateral (select jsonb_strip_nulls(jsonb_build_object('AssociationFee', cents / 100.0, 'AssociationFeeFrequency', paid,
        'AssociationFee2', case when paid2 is not null then (cents % 97) / 100.0 end, 'AssociationFee2Frequency', paid2)) as answers) a
      cross join lateral (select a.answers as "OsmlsLocalFields") "Property"`);
    expect(pairs.rows).toHaveLength(240 * 4 * 3);
    const differ = (pairs.rows as { OsmlsLocalFields: Record<string, number>; dues: string | null }[]).filter((r) => Number(r.dues) !== monthlyDues(r));
    expect(differ.slice(0, 3)).toEqual([]);
  });
});

describe("land without bedrooms and bathrooms", () => {
  const land = (changes: Record<string, unknown> = {}) => ({ ...input({ PropertyType: "Land", ...changes }) });
  // What the form sends for land: nothing at all for these two.
  const unasked = (changes: Record<string, unknown> = {}) => {
    const { BedroomsTotal, BathroomsTotalInteger, ...rest } = land(changes);
    void BedroomsTotal; void BathroomsTotalInteger;
    return rest;
  };

  it("keeps the three cases apart: land with old zeros, land not asked, and a home with none", async () => {
    const old = await createListing(agent, land({ StreetNumber: "70", BedroomsTotal: "0", BathroomsTotalInteger: "0" }));
    const fresh = await createListing(agent, unasked({ StreetNumber: "71" }));
    const studio = await createListing(agent, input({ StreetNumber: "72", BedroomsTotal: "0" }));
    expect([old, fresh, studio].map((l) => l.BedroomsTotal)).toEqual([0, null, 0]);
    // Saving the old one from today's form keeps its zeros and records no change to them.
    const saved = await updateListing(agent, old.ListingKey, unasked({ StreetNumber: "70", ListPrice: "450000" }));
    expect([saved.listing.BedroomsTotal, saved.listing.BathroomsTotalInteger, saved.changedFields]).toEqual([0, 0, ["ListPrice"]]);
    expect(await found({ minBeds: 0 })).toEqual(["70", "72"]);
    expect(await found({})).toEqual(["70", "71", "72"]);
  });

  it("removes and asks again for them as the type changes, with history", async () => {
    const home = await createListing(agent, input({ StreetNumber: "73" }));
    const asLand = await updateListing(agent, home.ListingKey, unasked({ StreetNumber: "73" }));
    expect([asLand.listing.BedroomsTotal, asLand.listing.BathroomsTotalInteger]).toEqual([null, null]);
    expect((await historyOf(home.ListingKey)).find((h) => h.FieldName === "BedroomsTotal")).toMatchObject({ PreviousValue: "3", NewValue: null });
    const back = await failure(updateListing(agent, home.ListingKey, unasked({ StreetNumber: "73", PropertyType: "Residential" })));
    expect(Object.keys(back.fieldErrors).sort()).toEqual(["BathroomsTotalInteger", "BedroomsTotal"]);
  });

  it("is refused by the database for any other type", async () => {
    const home = await createListing(agent, input({ StreetNumber: "74" }));
    await expect(db.update(property).set({ BedroomsTotal: null }).where(eq(property.ListingKey, home.ListingKey))).rejects.toBeTruthy();
  });

  it("is blank in reports, files and the feed, and finds comparable land", async () => {
    const sold = { StandardStatus: "Closed", OsmlsBuyerRepresentation: "No agent", ClosePrice: "90000", CloseDate: await mlsDate(new Date()) };
    const fresh = await createListing(agent, unasked({ StreetNumber: "75" }));
    const old = await createListing(agent, land({ StreetNumber: "76", BedroomsTotal: "0", BathroomsTotalInteger: "0" }));
    await updateListing(agent, fresh.ListingKey, unasked({ StreetNumber: "75", StandardStatus: "Pending" }));
    await updateListing(agent, fresh.ListingKey, unasked({ StreetNumber: "75", ...sold }));
    const comparables = await findComparables(old, defaultComparableCriteria(old), EVERYTHING);
    expect(comparables.map((c) => c.listing.ListingKey)).toContain(fresh.ListingKey);
    const report = await listingReport(agent, fresh.ListingKey, "client");
    expect(report && "listings" in report ? report.listings[0] : report).toMatchObject({ BedroomsTotal: null, BathroomsTotalInteger: null });
    const file = (await searchExport(agent, criteria({ listingId: fresh.ListingId }), "client"))!;
    expect(file.rows[0][file.columns.indexOf("BedroomsTotal")]).toBeNull();
    // The feed gives null, which is not 0: to a consumer's filter as well.
    const { token } = await createDataConsumer(staff, { name: `Described land ${Date.now()}`, feed: "full" });
    const ask = async (filter: string) => {
      const query = `$select=ListingKey,BedroomsTotal&$filter=${encodeURIComponent(`City eq '${CITY}' and ${filter}`)}`;
      const response = await feed(new Request(`http://localhost:3000/api/reso/Property?${query}`, { headers: { Authorization: `Bearer ${token}` } }), { params: Promise.resolve({ path: ["Property"] }) });
      expect(response.status).toBe(200);
      return ((await response.json()).value as { ListingKey: string; BedroomsTotal: number | null }[]).map((v) => [v.ListingKey, v.BedroomsTotal]);
    };
    expect(await ask("BedroomsTotal eq null")).toEqual([[fresh.ListingKey, null]]);
    expect(await ask("BedroomsTotal eq 0")).toEqual([[old.ListingKey, 0]]);
  });
});

describe("descriptions", () => {
  const spare = { name: "TestSpare", label: "Test spare", kind: "number", propertyTypes: ["Residential"] };

  it("adds a field to a running installation, with no change to the database's structure", async () => {
    const columns = async () => (await db.execute(sql`select count(*)::int as n from information_schema.columns where table_schema = 'public'`)).rows[0].n;
    const before = await columns();
    // Until it is described it is not a field, so nothing is kept for it.
    expect(answersOf(await createListing(agent, input({ TestSpare: "4" })))).toEqual({});
    expect(await loadFieldDefinitions(spare)).toEqual([{ name: "TestSpare", outcome: "added" }]);
    const made = await createListing(agent, input({ StreetNumber: "40", TestSpare: "4" }));
    expect(answersOf(made)).toEqual({ TestSpare: 4 });
    expect(await found({ fields: { TestSpare: { min: 4 } } })).toEqual(["40"]);
    expect(await columns()).toBe(before);
    expect(await loadFieldDefinitions(spare)).toEqual([{ name: "TestSpare", outcome: "unchanged" }]);
  });

  it("refuses what would break answers already given, and loads all of a file or none of it", async () => {
    await loadFieldDefinitions([spare, { name: "TestPick", label: "Test pick", kind: "choice", choices: ["A", "B"], propertyTypes: ["Residential"] }]);
    const refuse = (raw: unknown, why: RegExp) => expect(loadFieldDefinitions(raw)).rejects.toThrow(why);
    await refuse({ ...spare, kind: "amount" }, /kind is number and cannot change/);
    await refuse({ name: "TestPick", label: "Test pick", kind: "choice", choices: ["A"], propertyTypes: ["Residential"] }, /"B" cannot be removed/);
    await refuse({ ...spare, name: "YearBuilt" }, /already has this field/);
    await refuse([spare, spare], /described twice/);
    await refuse([], /nothing to load/);
    await refuse([{ ...spare, name: "TestNew" }, { ...spare, kind: "amount" }], /cannot change/);
    expect((await listFieldDefinitions()).map((d) => d.name)).not.toContain("TestNew");
    await refuse({ ...spare, searchable: false }, /cannot be taken away/);
    expect(await loadFieldDefinitions({ name: "TestPick", label: "Test pick", kind: "choice", choices: ["A", "B", "C"], propertyTypes: ["Residential"] })).toEqual([{ name: "TestPick", outcome: "changed" }]);
  });

  it("keeps answers, history and saved searches when a field is retired", async () => {
    await loadFieldDefinitions(spare);
    const made = await createListing(agent, input({ StreetNumber: "50", TestSpare: "7" }));
    const saved = await createSavedSearch(agent, "Described retired", criteria({ fields: { TestSpare: { min: 5 } } }));
    await loadFieldDefinitions({ ...spare, retired: true });
    const { listing } = await updateListing(agent, made.ListingKey, input({ StreetNumber: "50", ListPrice: "470000" }));
    expect(answersOf(listing)).toEqual({ TestSpare: 7 });
    await createListing(agent, input({ StreetNumber: "51" }));
    const opened = await openSavedSearch(agent, saved.SavedSearchKey);
    expect(opened!.ignored).toEqual([]);
    // Not wider than it was: the listing that never answered is still left out.
    expect((await searchListings(criteriaToFilters(opened!.criteria, agent))).rows.map((r) => r.listing.StreetNumber)).toEqual(["50"]);
    expect((await getActivity(agent, saved.SavedSearchKey))!.retired).toEqual(["Test spare"]);
    // Once the property is land the answer no longer describes it: it goes, the search stops finding it, and history keeps it.
    const land = await updateListing(agent, made.ListingKey, input({ StreetNumber: "50", PropertyType: "Land" }));
    expect(answersOf(land.listing)).toEqual({});
    expect((await searchListings(criteriaToFilters(opened!.criteria, agent))).rows).toEqual([]);
    expect((await historyOf(made.ListingKey)).find((h) => h.FieldName === "TestSpare")).toMatchObject({ PreviousValue: "7", NewValue: null });
    await loadFieldDefinitions(spare);
  });

  it("loads from a file with the command, and says why when it will not", async () => {
    const file = path.join(await mkdtemp(path.join(tmpdir(), "osmls-fields-")), "fields.json");
    const run = () => execFileSync("pnpm", ["exec", "tsx", "scripts/load-fields.ts", file], { env: process.env, encoding: "utf8", stdio: "pipe" });
    await writeFile(file, JSON.stringify([{ ...spare, name: "TestByFile" }]));
    expect(run()).toContain("TestByFile: added");
    await writeFile(file, JSON.stringify([{ ...spare, name: "TestByFile", kind: "amount" }]));
    expect(() => run()).toThrow(/Nothing was loaded/);
  });
});

describe("what does not carry the new fields", () => {
  it("is a client copy, an agent report and an exported file", async () => {
    // A word no key, number or date can contain, so finding it means the answer itself got out.
    await loadFieldDefinitions({ name: "TestSecret", label: "Test secret", kind: "choice", choices: ["Zanzibar"], propertyTypes: ["Residential"] });
    const made = await createListing(agent, input({ StreetNumber: "60", GarageSpaces: "2", TestSecret: "Zanzibar" }));
    expect(answersOf(made)).toMatchObject({ TestSecret: "Zanzibar" });
    const carried = /GarageSpaces|TestSecret|Zanzibar|OsmlsLocalFields/;
    for (const copy of ["client", "agent"] as const) expect(JSON.stringify(await listingReport(agent, made.ListingKey, copy))).not.toMatch(carried);
    for (const kind of ["client", "agent"] as const) expect(toCsv((await searchExport(agent, criteria({}), kind))!)).not.toMatch(carried);
  });
});
