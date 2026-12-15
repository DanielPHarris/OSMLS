/*
 * Described listing fields against the test database: entry, history, search,
 * saved searches, and loading descriptions. The fields named Test* are added
 * by these tests and removed at the end.
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { asc, eq, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { fieldDefinition, historyTransactional, member, property, savedSearch, type Member } from "../src/db/schema";
import { getActivity } from "../src/lib/activity";
import { searchExport, toCsv } from "../src/lib/exports";
import { listFieldDefinitions, loadFieldDefinitions } from "../src/lib/field-definitions";
import { answersOf } from "../src/lib/listing-fields";
import { ListingError, createListing, searchListings, updateListing } from "../src/lib/listings";
import { listingReport } from "../src/lib/reports";
import { createSavedSearch, openSavedSearch } from "../src/lib/saved-work";
import { DEFAULT_CRITERIA, criteriaToFilters, type SearchCriteria } from "../src/lib/search-criteria";

let agent: Member;
let staff: Member;
const CITY = "Fieldsborough";
const input = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-15",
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
  await db.delete(fieldDefinition).where(like(fieldDefinition.FieldName, "Test%"));
  await pool.end();
});

describe("entering and changing answers", () => {
  it("comes with stories and garage spaces, for homes only", async () => {
    // Left out: fields added by these tests, and by the browser tests if they ran on this database.
    expect((await listFieldDefinitions()).filter((d) => !/^(Test|E2e)/.test(d.name))).toMatchObject([
      { name: "Stories", kind: "number", increment: 1, propertyTypes: ["Residential"] },
      { name: "GarageSpaces", kind: "number", increment: 0.5, propertyTypes: ["Residential"] },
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
    expect(await historyOf(made.ListingKey)).toHaveLength(1);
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
