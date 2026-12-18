/*
 * Runs against the test database, which `pnpm test` creates and seeds. Needs the
 * PostgreSQL server (docker compose -f docker-compose.demo.yml up -d db). Each test creates its own listing.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { historyTransactional, member, property } from "../src/db/schema";
import { ListingError, createListing, searchListings, updateListing, type Actor } from "../src/lib/listings";

let listingAgent: Actor;
let otherAgent: Actor;
let staff: Actor;

const input = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active",
  PropertyType: "Residential",
  ListPrice: "500000",
  ListingContractDate: "2026-01-15",
  StreetNumber: "77",
  StreetName: "Integration Test Way",
  City: "Testville",
  StateOrProvince: "WA",
  PostalCode: "98999",
  BedroomsTotal: "3",
  BathroomsTotalInteger: "2",
  ...changes,
});

const historyFor = (key: string) =>
  db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, key));

beforeAll(async () => {
  const members = await db.select().from(member);
  const byId = (id: string) => {
    const m = members.find((x) => x.MemberMlsId === id);
    if (!m) throw new Error(`Seed data missing member ${id}. Run pnpm test:db.`);
    return m;
  };
  listingAgent = byId("AG1001");
  otherAgent = byId("AG2001");
  staff = byId("ST0001");
});

afterAll(() => pool.end());

describe("listing changes and their history", () => {
  it("records a new listing", async () => {
    const created = await createListing(listingAgent, input());
    expect(created.ListingId).toMatch(/^OS\d+$/);
    expect(created.OriginalListPrice).toBe(500000);
    expect(created.OnMarketDate).not.toBeNull();
    const history = await historyFor(created.ListingKey);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      ChangeType: "New Listing",
      NewValue: "Active",
      ChangedByMemberID: "AG1001",
      OsmlsStaffCorrection: false,
    });
  });

  it("records one row per changed field, with old and new values", async () => {
    const created = await createListing(listingAgent, input());
    const { listing, changedFields } = await updateListing(
      listingAgent,
      created.ListingKey,
      input({ ListPrice: "485000", BedroomsTotal: "4", StandardStatus: "Pending" }),
    );
    expect(changedFields.sort()).toEqual(["BedroomsTotal", "ListPrice", "StandardStatus"]);
    expect(listing.PriceChangeTimestamp).not.toBeNull();
    expect(listing.OriginalListPrice).toBe(500000);

    const rows = (await historyFor(created.ListingKey)).filter((r) => r.ChangeType !== "New Listing");
    const price = rows.find((r) => r.FieldName === "ListPrice");
    expect(price).toMatchObject({ PreviousValue: "500000", NewValue: "485000", ChangeType: "Price Change" });
    expect(rows.find((r) => r.FieldName === "StandardStatus")).toMatchObject({ PreviousValue: "Active", NewValue: "Pending" });
    expect(rows).toHaveLength(3);
  });

  it("writes nothing when nothing changed", async () => {
    const created = await createListing(listingAgent, input());
    const { changedFields } = await updateListing(listingAgent, created.ListingKey, input());
    expect(changedFields).toEqual([]);
    expect(await historyFor(created.ListingKey)).toHaveLength(1);
  });

  it("refuses a status change that is not permitted, and changes nothing", async () => {
    const created = await createListing(listingAgent, input());
    await expect(
      updateListing(listingAgent, created.ListingKey, input({ StandardStatus: "Closed", ClosePrice: "490000", CloseDate: "2026-02-01", ListPrice: "1" })),
    ).rejects.toThrow(ListingError);
    const [after] = await db.select().from(property).where(eq(property.ListingKey, created.ListingKey));
    expect(after.StandardStatus).toBe("Active");
    expect(after.ListPrice).toBe(500000);
    expect(await historyFor(created.ListingKey)).toHaveLength(1);
  });

  it("refuses edits from an agent who is not the listing agent", async () => {
    const created = await createListing(listingAgent, input());
    await expect(updateListing(otherAgent, created.ListingKey, input({ ListPrice: "1000" }))).rejects.toThrow(
      /listing agent or MLS staff/,
    );
  });

  it("locks closed listings for the agent but lets staff correct them with a reason", async () => {
    const created = await createListing(listingAgent, input());
    await updateListing(listingAgent, created.ListingKey, input({ StandardStatus: "Pending" }));
    const closed = input({ StandardStatus: "Closed", ClosePrice: "490000", CloseDate: "2026-02-01" });
    await updateListing(listingAgent, created.ListingKey, closed);

    await expect(updateListing(listingAgent, created.ListingKey, { ...closed, ClosePrice: "495000" })).rejects.toThrow(
      /only be changed by MLS staff/,
    );
    await expect(updateListing(staff, created.ListingKey, { ...closed, ClosePrice: "495000" }, "  ")).rejects.toThrow(
      /needs a reason/,
    );

    await updateListing(staff, created.ListingKey, { ...closed, ClosePrice: "495000" }, "Close price mistyped by agent.");
    const correction = (await historyFor(created.ListingKey)).find((r) => r.OsmlsStaffCorrection);
    expect(correction).toMatchObject({
      FieldName: "ClosePrice",
      PreviousValue: "490000",
      NewValue: "495000",
      ChangedByMemberID: "ST0001",
      OsmlsCorrectionReason: "Close price mistyped by agent.",
    });
  });

  it("does not let staff or agents without an office enter listings", async () => {
    await expect(createListing(staff, input())).rejects.toThrow(/Only agents/);
  });

  it("keeps history rows from being changed or deleted", async () => {
    const created = await createListing(listingAgent, input());
    const where = eq(historyTransactional.ResourceRecordKey, created.ListingKey);
    // The database error is wrapped; the trigger's message is on the cause.
    const refusal = { cause: expect.objectContaining({ message: expect.stringMatching(/append-only/) }) };
    await expect(db.update(historyTransactional).set({ NewValue: "tampered" }).where(where)).rejects.toMatchObject(refusal);
    await expect(db.delete(historyTransactional).where(where)).rejects.toMatchObject(refusal);
    expect((await historyFor(created.ListingKey))[0].NewValue).toBe("Active");
  });

  it("enforces required values in the database itself", async () => {
    const created = await createListing(listingAgent, input());
    await expect(
      db.execute(sql`update "Property" set "StandardStatus" = 'Sold' where "ListingKey" = ${created.ListingKey}`),
    ).rejects.toBeTruthy();
    await expect(
      db.execute(sql`update "Property" set "ListPrice" = 0 where "ListingKey" = ${created.ListingKey}`),
    ).rejects.toBeTruthy();
  });
});

describe("map location", () => {
  it("records setting, moving, and removing the pin in history", async () => {
    const created = await createListing(listingAgent, input({ Latitude: "47.31", Longitude: "-122.26" }));
    expect([created.Latitude, created.Longitude]).toEqual([47.31, -122.26]);

    await updateListing(listingAgent, created.ListingKey, input({ Latitude: "47.32", Longitude: "-122.26" }));
    const { changedFields } = await updateListing(listingAgent, created.ListingKey, input());
    expect(changedFields.sort()).toEqual(["Latitude", "Longitude"]);

    const rows = (await historyFor(created.ListingKey)).filter((r) => r.FieldName === "Latitude" || r.FieldName === "Longitude");
    expect(rows.map((r) => [r.FieldName, r.PreviousValue, r.NewValue]).sort()).toEqual([
      ["Latitude", "47.31", "47.32"],
      ["Latitude", "47.32", null],
      ["Longitude", "-122.26", null],
    ]);
  });

  it("is refused by the database when half set or out of range", async () => {
    const created = await createListing(listingAgent, input());
    const set = (assignment: string) =>
      db.execute(sql.raw(`update "Property" set ${assignment} where "ListingKey" = '${created.ListingKey}'`));
    await expect(set(`"Latitude" = 47.3`)).rejects.toBeTruthy();
    await expect(set(`"Latitude" = 91, "Longitude" = 0`)).rejects.toBeTruthy();
    await expect(set(`"Latitude" = 0, "Longitude" = 181`)).rejects.toBeTruthy();
    await expect(set(`"Latitude" = 47.3, "Longitude" = -122.2`)).resolves.toBeTruthy();
  });
});

describe("search within a map area", () => {
  it("returns listings inside the area, combined with other filters, and leaves out those with no pin", async () => {
    // A street name unique to this run keeps earlier runs out of the counts.
    const street = `Area Test Blvd ${Date.now()}`;
    const make = (changes: Record<string, unknown>) => createListing(listingAgent, input({ StreetName: street, ...changes }));
    const inside = await make({ Latitude: "10.5", Longitude: "20.5", ListPrice: "300000" });
    const insideDear = await make({ Latitude: "10.6", Longitude: "20.6", ListPrice: "900000" });
    const outside = await make({ Latitude: "12", Longitude: "20.5" });
    const onEdge = await make({ Latitude: "11", Longitude: "21" });
    const noPin = await make({});

    const area = { west: 20, south: 10, east: 21, north: 11 };
    const search = async (filters: Parameters<typeof searchListings>[0]) => {
      const result = await searchListings({ address: street, ...filters });
      return { keys: result.rows.map((r) => r.listing.ListingKey).sort(), withoutLocation: result.withoutLocation };
    };
    const sorted = (...listings: { ListingKey: string }[]) => listings.map((l) => l.ListingKey).sort();

    // Ordinary search: everything, including the listing with no pin.
    const all = await search({});
    expect(all.keys).toEqual(sorted(inside, insideDear, outside, onEdge, noPin));
    expect(all.withoutLocation).toBe(1);

    // Area search: only pins inside or on the edge; the unpinned listing is left out but counted.
    const inArea = await search({ bounds: area });
    expect(inArea.keys).toEqual(sorted(inside, insideDear, onEdge));
    expect(inArea.withoutLocation).toBe(1);

    // Other filters still apply inside the area.
    expect((await search({ bounds: area, maxPrice: 400000 })).keys).toEqual(sorted(inside));
    expect((await search({ bounds: area, statuses: ["Pending"] })).keys).toEqual([]);
    expect((await search({ bounds: { west: -10, south: -10, east: -5, north: -5 } })).keys).toEqual([]);
  });
});

describe("search", () => {
  it("finds a listing by number, by address, and by combined filters", async () => {
    const created = await createListing(listingAgent, input({ StreetName: "Searchable Quartz Ln", ListPrice: "612345", BedroomsTotal: "5" }));
    const keys = async (filters: Parameters<typeof searchListings>[0]) =>
      (await searchListings(filters)).rows.map((r) => r.listing.ListingKey);

    expect(await keys({ listingId: created.ListingId.toLowerCase() })).toEqual([created.ListingKey]);
    expect(await keys({ address: "quartz" })).toContain(created.ListingKey);
    expect(await keys({ city: "testville", postalCode: "98999", minPrice: 612345, maxPrice: 612345, minBeds: 5, statuses: ["Active"] })).toContain(created.ListingKey);
    expect(await keys({ address: "quartz", statuses: ["Pending"] })).not.toContain(created.ListingKey);
    expect(await keys({ address: "quartz", minBeds: 6 })).not.toContain(created.ListingKey);
    expect(await keys({ address: "100%_match" })).toEqual([]);
  });
});

describe("correcting the original list price (rehearsal scenario X4)", () => {
  it("lets staff correct it with a reason, in any status, without it being a price change", async () => {
    const { correctOriginalListPrice } = await import("../src/lib/listings");
    // Entered as 50,000 by mistake for 500,000, then the list price was put right as an ordinary edit.
    const created = await createListing(listingAgent, input({ ListPrice: "50000" }));
    const { listing: repriced } = await updateListing(listingAgent, created.ListingKey, input({ ListPrice: "500000" }));
    expect(repriced.OriginalListPrice).toBe(50000);

    await expect(correctOriginalListPrice(listingAgent, created.ListingKey, "500000", "My mistake")).rejects.toThrow("Only MLS staff can correct the original list price.");
    await expect(correctOriginalListPrice(otherAgent, created.ListingKey, "500000", "Not mine")).rejects.toThrow("Only MLS staff");
    await expect(correctOriginalListPrice(staff, created.ListingKey, "500000", " ")).rejects.toMatchObject({ fieldErrors: { correctionReason: "Explain why this correction is being made." } });
    await expect(correctOriginalListPrice(staff, created.ListingKey, "0", "Typing mistake")).rejects.toMatchObject({ fieldErrors: { OriginalListPrice: "Original list price must be greater than zero." } });
    await expect(correctOriginalListPrice(staff, created.ListingKey, "abc", "Typing mistake")).rejects.toMatchObject({ fieldErrors: { OriginalListPrice: "Original list price must be a number." } });
    // Finer than a cent would be rounded when stored: to nothing, or to what is already there.
    for (const finer of ["0.001", "500000.001", "50000.005"])
      await expect(correctOriginalListPrice(staff, created.ListingKey, finer, "Typing mistake")).rejects.toMatchObject({ fieldErrors: { OriginalListPrice: "Original list price can have at most two decimal places." } });
    expect((await historyFor(created.ListingKey)).filter((h) => h.FieldName === "OriginalListPrice")).toHaveLength(0);
    expect((await correctOriginalListPrice(staff, created.ListingKey, "50000.50", "To the cent")).OriginalListPrice).toBe(50000.5);

    const corrected = await correctOriginalListPrice(staff, created.ListingKey, "$500,000", "Entered as 50,000 by mistake");
    expect(corrected.OriginalListPrice).toBe(500000);
    // The list price, and when it last changed, are as they were.
    expect(corrected.ListPrice).toBe(500000);
    expect(corrected.PriceChangeTimestamp).toEqual(repriced.PriceChangeTimestamp);
    expect(corrected.ModificationTimestamp.getTime()).toBeGreaterThanOrEqual(repriced.ModificationTimestamp.getTime());

    const rows = (await historyFor(created.ListingKey)).filter((h) => h.FieldName === "OriginalListPrice").sort((a, b) => a.OsmlsSequence - b.OsmlsSequence);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      PreviousValue: "50000.5", NewValue: "500000", ChangeType: "Original Price Correction",
      ChangedByMemberID: "ST0001", OsmlsStaffCorrection: true, OsmlsCorrectionReason: "Entered as 50,000 by mistake",
    });
    // One price change is on record, the agent's, and no more.
    expect((await historyFor(created.ListingKey)).filter((h) => h.ChangeType === "Price Change")).toHaveLength(1);

    // Saying what is already so records nothing.
    await correctOriginalListPrice(staff, created.ListingKey, "500000", "Again");
    expect((await historyFor(created.ListingKey)).filter((h) => h.FieldName === "OriginalListPrice")).toHaveLength(2);

    // A closed listing can be corrected too.
    await updateListing(listingAgent, created.ListingKey, input({ StandardStatus: "Pending", ListPrice: "500000" }));
    await updateListing(listingAgent, created.ListingKey, input({ StandardStatus: "Closed", ListPrice: "500000", ClosePrice: "495000", CloseDate: "2026-02-01" }));
    expect((await correctOriginalListPrice(staff, created.ListingKey, "510000", "Agreement shows 510,000")).OriginalListPrice).toBe(510000);
  });
});
