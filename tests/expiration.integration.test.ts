/*
 * The date a listing's agreement ends: asked of every new listing, seen only by
 * the listing agent and MLS staff, extended by the agent and otherwise changed
 * by staff. And history written by OSMLS itself, with no member as its author.
 * Runs against the test database.
 */
import { DEFAULT_CRITERIA, criteriaToFilters } from "../src/lib/search-criteria";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { historyTransactional, listingAgreement, member, property, type Member } from "../src/db/schema";
import { brokerageKeyOf } from "../src/lib/brokerage";
import { draftState } from "../src/lib/drafts";
import { AGENT_EXPORT_COLUMNS } from "../src/lib/exports";
import { createListing, expirationFor, getHistory, getListing, localDate, mlsDate, searchListings, updateListing, validatedNewListing } from "../src/lib/listings";
import { LISTING_COLUMNS } from "../src/lib/rules/imports";
import { FEEDS, SERVED_RESOURCES } from "../src/lib/rules/data-exchange";

let listingAgent: Member;
let colleague: Member;
let otherAgent: Member;
let staff: Member;
let serial = 0;
const run = Date.now();

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const input = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-15", ExpirationDate: day(90),
  StreetNumber: "9", StreetName: `Expiration Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999", BedroomsTotal: "3", BathroomsTotalInteger: "2",
  ...changes,
});
/** The fields as a form that does not ask for the date would send them. */
const withoutDate = (fields: Record<string, unknown>) => Object.fromEntries(Object.entries(fields).filter(([name]) => name !== "ExpirationDate"));
const make = (changes: Record<string, unknown> = {}) => createListing(listingAgent, input({ StreetNumber: String(++serial), ...changes }));
const fieldErrors = async (attempt: Promise<unknown>) => attempt.then(() => ({}), (err) => (err as { fieldErrors: Record<string, string> }).fieldErrors);
const stored = (key: string) => expirationFor(db, key);
const dateRows = async (key: string) =>
  (await db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, key)).orderBy(historyTransactional.OsmlsSequence))
    .filter((h) => h.FieldName === "ExpirationDate")
    .map((h) => [h.PreviousValue, h.NewValue, h.ChangeType, h.ChangedByMemberID, h.OsmlsCorrectionReason]);
const loaded = async (m: Member) => ({ ...m, OsmlsBrokerageKey: await brokerageKeyOf(db, m.OfficeKey) });

beforeAll(async () => {
  const members = await db.select().from(member);
  const byId = (id: string) => members.find((m) => m.MemberMlsId === id)!;
  listingAgent = byId("AG1001");
  otherAgent = byId("AG2001");
  staff = byId("ST0001");
  colleague = members.find((m) => m.OsmlsRole === "agent" && m.MemberStatus === "Active" && m.OfficeKey === listingAgent.OfficeKey && m.MemberKey !== listingAgent.MemberKey)!;
  expect(colleague, "the seed has a second agent in the listing agent's office").toBeTruthy();
});
afterAll(() => pool.end());

describe("a new listing", () => {
  it("has to say when its agreement ends, after it began and not yet", async () => {
    expect(await fieldErrors(make({ ExpirationDate: "" }))).toEqual({ ExpirationDate: "Enter the date the listing agreement expires." });
    expect(await fieldErrors(createListing(listingAgent, withoutDate(input())))).toEqual({ ExpirationDate: "Enter the date the listing agreement expires." });
    expect(await fieldErrors(make({ ExpirationDate: "2026-02-31" }))).toEqual({ ExpirationDate: "Expiration date must be a real date." });
    expect(await fieldErrors(make({ ExpirationDate: "2026-01-15" }))).toEqual({ ExpirationDate: "Expiration date must be after the listing contract date." });
    expect(await fieldErrors(make({ ExpirationDate: day(-1) }))).toEqual({ ExpirationDate: "Expiration date must be in the future." });
    // Said with whatever else is wrong, not after it.
    expect(Object.keys(await fieldErrors(make({ ExpirationDate: "", ListPrice: "0" }))).sort()).toEqual(["ExpirationDate", "ListPrice"]);

    const made = await make();
    expect(await stored(made.ListingKey)).toBe(day(90));
    expect(await dateRows(made.ListingKey)).toEqual([[null, day(90), null, "AG1001", null]]);
  });

  it("counts the day by the MLS's own clock, not the server's", async () => {
    // Six in the evening in Las Vegas on the 18th is already the 19th by a clock kept in UTC.
    const evening = new Date("2026-12-19T02:00:00Z");
    expect(localDate(evening, "America/Los_Angeles")).toBe("2026-12-18");
    const fields = input({ ListingContractDate: "2026-12-01" });
    // The check is handed the MLS's date, and that is all it goes by.
    expect(validatedNewListing({ ...fields, ExpirationDate: "2026-12-19" }, "2026-12-18").ExpirationDate).toBe("2026-12-19");
    expect(() => validatedNewListing({ ...fields, ExpirationDate: "2026-12-18" }, "2026-12-18")).toThrow("Some fields need attention.");
    expect(() => validatedNewListing({ ...fields, ExpirationDate: "2026-12-19" }, "2026-12-19")).toThrow("Some fields need attention.");

    // Entered at that moment: the day after the MLS's own date is accepted, and that date itself is not.
    const today = await mlsDate(evening);
    const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const entered = { ...fields, ListingContractDate: "2026-12-01", StreetNumber: String(++serial) };
    expect(await fieldErrors(createListing(listingAgent, { ...entered, ExpirationDate: today }, { at: evening }))).toEqual({ ExpirationDate: "Expiration date must be in the future." });
    const made = await createListing(listingAgent, { ...entered, ExpirationDate: tomorrow }, { at: evening });
    expect(await stored(made.ListingKey)).toBe(tomorrow);
    // An extension is counted the same way. The listing is under contract by then, so that its date running out does
    // not also make it one that is expiring, which its agent could not change at all (expiry.integration.test.ts).
    const pending = { ...entered, StandardStatus: "Pending" };
    await updateListing(listingAgent, made.ListingKey, { ...pending, ExpirationDate: tomorrow }, null, { at: evening });
    await updateListing(staff, made.ListingKey, { ...pending, ExpirationDate: "2026-12-05" }, "Set back for the test", { at: evening });
    expect(await fieldErrors(updateListing(listingAgent, made.ListingKey, { ...pending, ExpirationDate: today }, null, { at: evening }))).toEqual({ ExpirationDate: "Expiration date must be in the future." });
    await updateListing(listingAgent, made.ListingKey, { ...pending, ExpirationDate: tomorrow }, null, { at: evening });
    expect(await stored(made.ListingKey)).toBe(tomorrow);
  });

  it("is asked for in a draft, and in a file of listings to import", () => {
    const complete = { PropertyType: "Land", ListPrice: "1", ListingContractDate: "2026-01-15", StreetNumber: "1", StreetName: "A", City: "B", StateOrProvince: "WA", PostalCode: "98999" };
    const problems = (answers: Record<string, string>, today?: string) => Object.fromEntries(draftState([], answers, today).problems.map((p) => [p.name, p.message]));
    expect(problems(complete)).toEqual({ ExpirationDate: null });
    expect(problems({ ...complete, ExpirationDate: "2026-06-30" }, "2026-06-30")).toEqual({ ExpirationDate: "Expiration date must be in the future." });
    expect(problems({ ...complete, ExpirationDate: "2026-06-30" }, "2026-06-29")).toEqual({});
    expect(LISTING_COLUMNS).toContain("ExpirationDate");
  });
});

describe("who is shown the date", () => {
  it("is the listing agent and MLS staff, and nobody else", async () => {
    const made = await make();
    const shown = async (viewer: Member) => (await getListing(made.ListingKey, await loaded(viewer)))!.expirationDate;
    expect(await shown(listingAgent)).toBe(day(90));
    expect(await shown(staff)).toBe(day(90));
    // A colleague in the same office sees the listing's office documents, and not this.
    expect(await shown(colleague)).toBeNull();
    expect(await shown(otherAgent)).toBeNull();
    expect((await getListing(made.ListingKey, null))!.expirationDate).toBeNull();
    expect((await getListing(made.ListingKey, { ...(await loaded(listingAgent)), MemberStatus: "Inactive" }))!.expirationDate).toBeNull();
    // The listing agent, once with another brokerage.
    expect((await getListing(made.ListingKey, { ...listingAgent, OfficeKey: otherAgent.OfficeKey, OsmlsBrokerageKey: await brokerageKeyOf(db, otherAgent.OfficeKey) }))!.expirationDate).toBeNull();
  });

  it("is not on the listing at all, so nothing that reads a listing can pass it on", async () => {
    const made = await make({ City: `Expiryville${run}` });
    const [row] = await db.select().from(property).where(eq(property.ListingKey, made.ListingKey));
    expect(Object.keys(row)).not.toContain("ExpirationDate");
    expect(JSON.stringify(row)).not.toContain(day(90));
    const found = await searchListings(criteriaToFilters({ ...DEFAULT_CRITERIA, city: `Expiryville${run}`, statuses: [] }, await loaded(colleague)));
    expect(found.rows).toHaveLength(1);
    expect(JSON.stringify(found.rows)).not.toContain(day(90));
    // Nor in either feed, nor in a file a member can make.
    for (const resource of SERVED_RESOURCES) expect(resource.fields.map((f) => f.name)).not.toContain("ExpirationDate");
    expect(JSON.stringify(FEEDS)).not.toContain("ExpirationDate");
    expect(AGENT_EXPORT_COLUMNS).not.toContain("ExpirationDate");
  });
});

describe("changing the date", () => {
  it("lets the listing agent extend it, and keeps the date first given", async () => {
    const made = await make();
    const extended = await updateListing(listingAgent, made.ListingKey, input({ StreetNumber: made.StreetNumber, ExpirationDate: day(180) }));
    expect(extended.changedFields).toEqual(["ExpirationDate"]);
    expect(await stored(made.ListingKey)).toBe(day(180));
    // Left blank, or not sent, it stays as it is: it is changed, never removed.
    expect((await updateListing(listingAgent, made.ListingKey, input({ StreetNumber: made.StreetNumber, ExpirationDate: "", ListPrice: "490000" }))).changedFields).toEqual(["ListPrice"]);
    expect((await updateListing(listingAgent, made.ListingKey, withoutDate(input({ StreetNumber: made.StreetNumber, ListPrice: "480000" })))).changedFields).toEqual(["ListPrice"]);
    expect(await stored(made.ListingKey)).toBe(day(180));
    expect(await dateRows(made.ListingKey)).toEqual([
      [null, day(90), null, "AG1001", null],
      [day(90), day(180), "Agreement Extended", "AG1001", null],
    ]);
  });

  it("leaves ending it sooner, and every exception, to MLS staff with a reason", async () => {
    const made = await make();
    const edit = (changes: Record<string, unknown>) => input({ StreetNumber: made.StreetNumber, ...changes });
    expect(await fieldErrors(updateListing(listingAgent, made.ListingKey, edit({ ExpirationDate: day(30) })))).toEqual({ ExpirationDate: "Only MLS staff can move the expiration date earlier." });
    expect(await fieldErrors(updateListing(listingAgent, made.ListingKey, edit({ ExpirationDate: "2026-01-10" })))).toEqual({ ExpirationDate: "Expiration date must be after the listing contract date." });
    await expect(updateListing(otherAgent, made.ListingKey, edit({ ExpirationDate: day(200) }))).rejects.toThrow("Only the listing agent, someone with a position over it at its brokerage, or MLS staff can change this listing.");
    await expect(updateListing(staff, made.ListingKey, edit({ ExpirationDate: day(30) }))).rejects.toThrow("A staff correction needs a reason.");
    expect(await stored(made.ListingKey)).toBe(day(90));

    await updateListing(staff, made.ListingKey, edit({ ExpirationDate: day(30) }), "Seller and broker agreed to end it sooner");
    // Staff may record a date already past, where that is what the agreement says. The listing is under contract here,
    // so that its date running out does not also make it one that is expiring (expiry.integration.test.ts).
    await updateListing(staff, made.ListingKey, edit({ StandardStatus: "Pending", ExpirationDate: day(-2) }), "Agreement ended two days ago; entered late");
    expect(await stored(made.ListingKey)).toBe(day(-2));
    expect((await dateRows(made.ListingKey)).slice(1)).toEqual([
      [day(90), day(30), null, "ST0001", "Seller and broker agreed to end it sooner"],
      [day(30), day(-2), null, "ST0001", "Agreement ended two days ago; entered late"],
    ]);
    // The agent may extend from there, to a date still to come.
    expect(await fieldErrors(updateListing(listingAgent, made.ListingKey, edit({ StandardStatus: "Pending", ExpirationDate: day(-1) })))).toEqual({ ExpirationDate: "Expiration date must be in the future." });
    await updateListing(listingAgent, made.ListingKey, edit({ StandardStatus: "Pending", ExpirationDate: day(60) }));
    expect(await stored(made.ListingKey)).toBe(day(60));
  });

  it("checks the two dates of the agreement as they will stand, whichever was changed", async () => {
    const made = await make();
    const edit = (changes: Record<string, unknown>) => input({ StreetNumber: made.StreetNumber, ...changes });
    // An agreement from 15 January to 31 March.
    await updateListing(staff, made.ListingKey, edit({ ExpirationDate: "2026-03-31" }), "As the agreement says");
    // Its beginning moved past its end, with the end left blank on the form, or not sent at all.
    for (const sent of [edit({ ListingContractDate: "2026-04-15", ExpirationDate: "" }), withoutDate(edit({ ListingContractDate: "2026-04-15" }))])
      expect(await fieldErrors(updateListing(staff, made.ListingKey, sent, "Wrong beginning"))).toEqual({
        ListingContractDate: "The listing contract date must be before the date the agreement expires, 2026-03-31. Change that date as well.",
      });
    expect(await fieldErrors(updateListing(staff, made.ListingKey, edit({ ListingContractDate: "2026-03-31", ExpirationDate: "" }), "Same day"))).toHaveProperty("ListingContractDate");
    const [unchanged] = await db.select().from(property).where(eq(property.ListingKey, made.ListingKey));
    expect([unchanged.ListingContractDate, await stored(made.ListingKey)]).toEqual(["2026-01-15", "2026-03-31"]);
    // Both moved together, or the beginning moved to a day still before the end, is accepted.
    await updateListing(staff, made.ListingKey, edit({ ListingContractDate: "2026-03-30", ExpirationDate: "" }), "Began later");
    await updateListing(staff, made.ListingKey, edit({ ListingContractDate: "2026-04-15", ExpirationDate: "2026-09-30" }), "A new agreement");
    expect(await stored(made.ListingKey)).toBe("2026-09-30");
  });

  it("asks nothing of a listing entered before the date was asked for, and takes one when given", async () => {
    const made = await make();
    await db.delete(listingAgreement).where(eq(listingAgreement.ListingKey, made.ListingKey));
    const edit = (changes: Record<string, unknown>) => ({ ...withoutDate(input({ StreetNumber: made.StreetNumber })), ...changes });
    expect((await updateListing(listingAgent, made.ListingKey, edit({ ListPrice: "470000" }))).changedFields).toEqual(["ListPrice"]);
    expect(await stored(made.ListingKey)).toBeNull();
    expect((await getListing(made.ListingKey, await loaded(listingAgent)))!.expirationDate).toBeNull();
    await updateListing(listingAgent, made.ListingKey, edit({ ListPrice: "470000", ExpirationDate: day(45) }));
    expect(await stored(made.ListingKey)).toBe(day(45));
  });
});

describe("a change OSMLS makes by itself", () => {
  const row = (key: string, id: string, more: Record<string, unknown>) => ({
    ResourceRecordKey: key, ResourceRecordID: id, ClassName: "Residential", FieldName: "StandardStatus", PreviousValue: "Active", NewValue: "Expired", ChangeType: "Expired", ...more,
  });

  it("is recorded with the rule applied and no member, and read back as such", async () => {
    const made = await make();
    await db.insert(historyTransactional).values(row(made.ListingKey, made.ListingId, { OsmlsChangedBySystem: true, OsmlsRule: `Listing agreement ended ${day(-1)}`, OsmlsRuleVersion: 3 }));
    const history = await getHistory(made.ListingKey);
    expect(history).toHaveLength(3);
    const bySystem = history.find((h) => h.entry.OsmlsChangedBySystem)!;
    expect(bySystem).toMatchObject({ changedByName: null, changedByRole: null, entry: { ChangedByMemberKey: null, ChangedByMemberID: null, OsmlsRule: `Listing agreement ended ${day(-1)}`, OsmlsRuleVersion: 3, OsmlsStaffCorrection: false } });
    // A person's changes are read as before.
    expect(history.filter((h) => !h.entry.OsmlsChangedBySystem).every((h) => h.changedByName === listingAgent.MemberFullName && h.entry.OsmlsRule === null)).toBe(true);
  });

  it("cannot borrow a member's name, go without its rule, or be a person's change that claims one", async () => {
    const made = await make();
    const refused = (more: Record<string, unknown>) => expect(db.insert(historyTransactional).values(row(made.ListingKey, made.ListingId, more))).rejects.toThrow();
    await refused({ OsmlsChangedBySystem: true, OsmlsRule: "A rule", ChangedByMemberKey: staff.MemberKey, ChangedByMemberID: staff.MemberMlsId });
    await refused({ OsmlsChangedBySystem: true });
    await refused({ OsmlsChangedBySystem: true, OsmlsRule: "  " });
    await refused({ OsmlsChangedBySystem: true, OsmlsRule: "A rule", OsmlsStaffCorrection: true, OsmlsCorrectionReason: "Not a person's correction" });
    await refused({ ChangedByMemberKey: staff.MemberKey, ChangedByMemberID: staff.MemberMlsId, OsmlsRule: "A rule" });
    await refused({ ChangedByMemberKey: staff.MemberKey, ChangedByMemberID: staff.MemberMlsId, OsmlsRuleVersion: 1 });
    await refused({});
    // And like every history row, once written it cannot be changed or removed.
    await db.insert(historyTransactional).values(row(made.ListingKey, made.ListingId, { OsmlsChangedBySystem: true, OsmlsRule: "A rule" }));
    await expect(db.execute(sql`update "HistoryTransactional" set "OsmlsRule" = 'Another' where "ResourceRecordKey" = ${made.ListingKey}`)).rejects.toThrow();
    await expect(db.execute(sql`delete from "HistoryTransactional" where "ResourceRecordKey" = ${made.ListingKey}`)).rejects.toThrow();
  });
});
