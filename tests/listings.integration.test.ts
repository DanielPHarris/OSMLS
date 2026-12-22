/*
 * Runs against the test database, which `pnpm test` creates and seeds. Needs the
 * PostgreSQL server (docker compose -f docker-compose.demo.yml up -d db). Each test creates its own listing.
 */
import { EVERYTHING } from "../src/lib/access";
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
  ListingContractDate: "2026-01-15", ExpirationDate: "2999-12-31",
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
    // The listing itself, and the date its agreement ends as first given.
    expect(history).toHaveLength(2);
    expect(history.find((h) => h.FieldName === "ExpirationDate")).toMatchObject({ PreviousValue: null, NewValue: "2999-12-31", ChangedByMemberID: "AG1001" });
    expect(history.find((h) => h.ChangeType === "New Listing")).toMatchObject({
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

    const rows = (await historyFor(created.ListingKey)).filter((r) => r.ChangeType !== "New Listing" && r.FieldName !== "ExpirationDate");
    const price = rows.find((r) => r.FieldName === "ListPrice");
    expect(price).toMatchObject({ PreviousValue: "500000", NewValue: "485000", ChangeType: "Price Change" });
    expect(rows.find((r) => r.FieldName === "StandardStatus")).toMatchObject({ PreviousValue: "Active", NewValue: "Pending" });
    expect(rows).toHaveLength(3);
  });

  it("writes nothing when nothing changed", async () => {
    const created = await createListing(listingAgent, input());
    const { changedFields } = await updateListing(listingAgent, created.ListingKey, input());
    expect(changedFields).toEqual([]);
    expect(await historyFor(created.ListingKey)).toHaveLength(2);
  });

  it("refuses a status change that is not permitted, and changes nothing", async () => {
    const created = await createListing(listingAgent, input());
    await expect(
      updateListing(listingAgent, created.ListingKey, input({ StandardStatus: "Closed", OsmlsBuyerRepresentation: "No agent", ClosePrice: "490000", CloseDate: "2026-02-01", ListPrice: "1" })),
    ).rejects.toThrow(ListingError);
    const [after] = await db.select().from(property).where(eq(property.ListingKey, created.ListingKey));
    expect(after.StandardStatus).toBe("Active");
    expect(after.ListPrice).toBe(500000);
    expect(await historyFor(created.ListingKey)).toHaveLength(2);
  });

  it("refuses edits from an agent who is not the listing agent", async () => {
    const created = await createListing(listingAgent, input());
    await expect(updateListing(otherAgent, created.ListingKey, input({ ListPrice: "1000" }))).rejects.toThrow(
      /or MLS staff can change this listing/,
    );
  });

  it("locks closed listings for the agent but lets staff correct them with a reason", async () => {
    const created = await createListing(listingAgent, input());
    await updateListing(listingAgent, created.ListingKey, input({ StandardStatus: "Pending" }));
    const closed = input({ StandardStatus: "Closed", OsmlsBuyerRepresentation: "No agent", ClosePrice: "490000", CloseDate: "2026-02-01" });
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
    const search = async (filters: Omit<Parameters<typeof searchListings>[0], "seenAs">) => {
      const result = await searchListings({ seenAs: EVERYTHING, address: street, ...filters });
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
    const keys = async (filters: Omit<Parameters<typeof searchListings>[0], "seenAs">) =>
      (await searchListings({ seenAs: EVERYTHING, ...filters })).rows.map((r) => r.listing.ListingKey);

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
    await updateListing(listingAgent, created.ListingKey, input({ StandardStatus: "Closed", OsmlsBuyerRepresentation: "No agent", ListPrice: "500000", ClosePrice: "495000", CloseDate: "2026-02-01" }));
    expect((await correctOriginalListPrice(staff, created.ListingKey, "510000", "Agreement shows 510,000")).OriginalListPrice).toBe(510000);
  });
});

describe("the buyer's side of a sale (rehearsal scenario O4)", () => {
  const sale = (changes: Record<string, unknown> = {}) => input({ StandardStatus: "Closed", ClosePrice: "490000", CloseDate: "2026-02-01", ...changes });
  const pending = async () => {
    const created = await createListing(listingAgent, input());
    await updateListing(listingAgent, created.ListingKey, input({ StandardStatus: "Pending" }));
    return created.ListingKey;
  };
  const stored = async (key: string) => {
    const [row] = await db.select().from(property).where(eq(property.ListingKey, key));
    const { StandardStatus, OsmlsBuyerRepresentation, BuyerAgentKey, BuyerOfficeKey, BuyerAgentFullName, BuyerOfficeName } = row;
    return { StandardStatus, OsmlsBuyerRepresentation, BuyerAgentKey, BuyerOfficeKey, BuyerAgentFullName, BuyerOfficeName };
  };
  const nothing = { OsmlsBuyerRepresentation: null, BuyerAgentKey: null, BuyerOfficeKey: null, BuyerAgentFullName: null, BuyerOfficeName: null };

  it("cannot be closed without saying who represented the buyer", async () => {
    const key = await pending();
    await expect(updateListing(listingAgent, key, sale())).rejects.toMatchObject({ fieldErrors: { OsmlsBuyerRepresentation: "A closed listing needs to say who represented the buyer." } });
    await expect(updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Someone" }))).rejects.toMatchObject({ fieldErrors: { OsmlsBuyerRepresentation: "Choose who represented the buyer." } });
    expect(await stored(key)).toMatchObject({ StandardStatus: "Pending", ...nothing });
    // And it is a question for a sale only.
    await expect(updateListing(listingAgent, key, input({ StandardStatus: "Pending", OsmlsBuyerRepresentation: "No agent" }))).rejects.toMatchObject({ fieldErrors: { OsmlsBuyerRepresentation: "The buyer's side applies only to closed listings." } });
  });

  it("records an agent of this MLS with the office they are in, and keeps both when they move", async () => {
    const key = await pending();
    const [buyers] = await db.select().from(member).where(eq(member.MemberMlsId, "AG2001"));
    const { office } = await import("../src/db/schema");
    const [theirOffice] = await db.select().from(office).where(eq(office.OfficeKey, buyers.OfficeKey!));
    await expect(updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS" }))).rejects.toMatchObject({ fieldErrors: { BuyerAgentMemberId: "Choose the buyer's agent." } });
    await expect(updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "NOBODY" }))).rejects.toMatchObject({ fieldErrors: { BuyerAgentMemberId: "No agent of this MLS has that member ID. Choose one from the list." } });
    // MLS staff are not agents.
    await expect(updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "ST0001" }))).rejects.toMatchObject({ fieldErrors: { BuyerAgentMemberId: expect.stringContaining("No agent of this MLS") } });

    // As the form offers them: name, office, and the member ID at the end. A name typed for an outside agent is set aside.
    const { changedFields } = await updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: `${buyers.MemberFullName}, ${theirOffice.OfficeName} (AG2001)`, BuyerAgentFullName: "Typed By Mistake" }));
    const recorded = { OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentKey: buyers.MemberKey, BuyerOfficeKey: theirOffice.OfficeKey, BuyerAgentFullName: buyers.MemberFullName, BuyerOfficeName: theirOffice.OfficeName };
    expect(await stored(key)).toEqual({ StandardStatus: "Closed", ...recorded });
    expect(changedFields).toEqual(expect.arrayContaining(["OsmlsBuyerRepresentation", "BuyerAgentFullName", "BuyerOfficeName", "BuyerAgentKey", "BuyerOfficeKey"]));
    const history = await historyFor(key);
    expect(history.find((h) => h.FieldName === "BuyerAgentFullName")).toMatchObject({ PreviousValue: null, NewValue: buyers.MemberFullName, ChangedByMemberID: "AG1001" });

    // The agent is later in another office. A staff correction of something else, naming them again by ID alone, leaves the sale as recorded.
    const [elsewhere] = await db.select().from(office).where(eq(office.OfficeKey, listingAgent.OfficeKey!));
    await db.update(member).set({ OfficeKey: elsewhere.OfficeKey }).where(eq(member.MemberKey, buyers.MemberKey));
    try {
      const again = await updateListing(staff, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "AG2001", PublicRemarks: "Corrected." }), "Remarks corrected");
      expect(again.changedFields).toEqual(["PublicRemarks"]);
      expect(await stored(key)).toEqual({ StandardStatus: "Closed", ...recorded });
    } finally {
      await db.update(member).set({ OfficeKey: buyers.OfficeKey }).where(eq(member.MemberKey, buyers.MemberKey));
    }
  });

  it("stays correctable when the buyer's agent has since become MLS staff", async () => {
    const key = await pending();
    const [buyers] = await db.select().from(member).where(eq(member.MemberMlsId, "AG2001"));
    await updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "AG2001" }));
    const before = await stored(key);
    await db.update(member).set({ OsmlsRole: "staff", OfficeKey: null }).where(eq(member.MemberKey, buyers.MemberKey));
    try {
      const { changedFields } = await updateListing(staff, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "AG2001", PublicRemarks: "Corrected." }), "Remarks corrected");
      expect(changedFields).toEqual(["PublicRemarks"]);
      expect(await stored(key)).toEqual(before);
      // They cannot be named on another sale now.
      await expect(updateListing(listingAgent, await pending(), sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "AG2001" }))).rejects.toMatchObject({ fieldErrors: { BuyerAgentMemberId: expect.stringContaining("No agent of this MLS") } });
    } finally {
      await db.update(member).set({ OsmlsRole: "agent", OfficeKey: buyers.OfficeKey }).where(eq(member.MemberKey, buyers.MemberKey));
    }
  });

  it("tells two agents of the same name and office apart", async () => {
    const key = await pending();
    const [buyers] = await db.select().from(member).where(eq(member.MemberMlsId, "AG2001"));
    const twinId = `TW${Date.now()}`;
    const { createMember } = await import("../src/lib/members");
    const smtp = process.env.SMTP_URL;
    delete process.env.SMTP_URL;
    const { member: twin } = await createMember(staff as typeof buyers, {
      firstName: buyers.MemberFirstName, lastName: buyers.MemberLastName, email: `${twinId}@osmls.example`, memberId: twinId, role: "agent", officeKey: buyers.OfficeKey!, phone: "",
    }).finally(() => {
      process.env.SMTP_URL = smtp;
    });
    expect(twin.MemberFullName).toBe(buyers.MemberFullName);
    try {
      await updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "AG2001" }));
      const { changedFields } = await updateListing(staff, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: twinId }), "The other agent of that name");
      expect(changedFields).toEqual(["BuyerAgentKey"]);
      expect((await stored(key)).BuyerAgentKey).toBe(twin.MemberKey);
      expect((await historyFor(key)).filter((h) => h.FieldName === "BuyerAgentKey").map((h) => [h.PreviousValue, h.NewValue, h.OsmlsCorrectionReason])).toEqual(
        expect.arrayContaining([[null, buyers.MemberKey, null], [buyers.MemberKey, twin.MemberKey, "The other agent of that name"]]),
      );
    } finally {
      await db.update(member).set({ MemberStatus: "Inactive" }).where(eq(member.MemberKey, twin.MemberKey));
    }
  });

  it("records an agent outside this MLS by name and office, and the listing agent on both sides", async () => {
    const key = await pending();
    await expect(updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent outside this MLS", BuyerAgentFullName: " " }))).rejects.toMatchObject({
      fieldErrors: { BuyerAgentFullName: "Enter the buyer's agent's name.", BuyerOfficeName: "Enter the buyer's agent's office." },
    });
    // A member ID left over from another answer is set aside.
    await updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent outside this MLS", BuyerAgentFullName: " Dana Outsider ", BuyerOfficeName: "Elsewhere Realty", BuyerAgentMemberId: "AG2001" }));
    expect(await stored(key)).toEqual({ StandardStatus: "Closed", OsmlsBuyerRepresentation: "Agent outside this MLS", BuyerAgentKey: null, BuyerOfficeKey: null, BuyerAgentFullName: "Dana Outsider", BuyerOfficeName: "Elsewhere Realty" });

    const both = await pending();
    await updateListing(listingAgent, both, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "AG1001" }));
    expect(await stored(both)).toMatchObject({ BuyerAgentKey: listingAgent.MemberKey, BuyerOfficeKey: listingAgent.OfficeKey });
  });

  it("records that the buyer had no agent, apart from a sale with nothing recorded", async () => {
    const key = await pending();
    await updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "No agent", BuyerAgentFullName: "Set Aside" }));
    expect(await stored(key)).toEqual({ StandardStatus: "Closed", ...nothing, OsmlsBuyerRepresentation: "No agent" });
    // Once a sale has an answer it keeps one.
    await expect(updateListing(staff, key, sale(), "Clearing it")).rejects.toMatchObject({ fieldErrors: { OsmlsBuyerRepresentation: expect.stringContaining("who represented the buyer") } });
    // Staff change the answer as a correction.
    await updateListing(staff, key, sale({ OsmlsBuyerRepresentation: "Agent outside this MLS", BuyerAgentFullName: "Dana Outsider", BuyerOfficeName: "Elsewhere Realty" }), "The buyer did have an agent");
    expect((await historyFor(key)).filter((h) => h.FieldName === "OsmlsBuyerRepresentation").map((h) => [h.PreviousValue, h.NewValue, h.OsmlsStaffCorrection])).toEqual(
      expect.arrayContaining([[null, "No agent", false], ["No agent", "Agent outside this MLS", true]]),
    );

    // A sale recorded before the question was asked: staff can correct it without answering, or answer it.
    const old = await pending();
    await db.update(property).set({ StandardStatus: "Closed", ClosePrice: 490000, CloseDate: "2026-02-01" }).where(eq(property.ListingKey, old));
    await updateListing(staff, old, sale({ PublicRemarks: "An older sale." }), "Remarks corrected");
    expect(await stored(old)).toEqual({ StandardStatus: "Closed", ...nothing });
    await updateListing(staff, old, sale({ PublicRemarks: "An older sale.", OsmlsBuyerRepresentation: "No agent" }), "Buyer's side added from the file");
    expect((await stored(old)).OsmlsBuyerRepresentation).toBe("No agent");
  });

  it("is cleared when a sale recorded by mistake is put back", async () => {
    const key = await pending();
    await updateListing(listingAgent, key, sale({ OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "AG2001" }));
    await expect(updateListing(staff, key, input({ StandardStatus: "Pending", OsmlsBuyerRepresentation: "Agent of this MLS", BuyerAgentMemberId: "AG2001" }), "Not sold")).rejects.toMatchObject({
      fieldErrors: { OsmlsBuyerRepresentation: "The buyer's side applies only to closed listings." },
    });
    await updateListing(staff, key, input({ StandardStatus: "Pending" }), "Recorded as sold by mistake");
    expect(await stored(key)).toEqual({ StandardStatus: "Pending", ...nothing });
  });

  it("is in the member's export of sold listings", async () => {
    const { searchExport } = await import("../src/lib/exports");
    const street = `Buyer Side Way ${Date.now()}`;
    const created = await createListing(listingAgent, input({ StreetName: street, City: `Buyerville${Date.now()}` }));
    await updateListing(listingAgent, created.ListingKey, input({ StreetName: street, City: created.City, StandardStatus: "Pending" }));
    await updateListing(listingAgent, created.ListingKey, sale({ StreetName: street, City: created.City, OsmlsBuyerRepresentation: "Agent outside this MLS", BuyerAgentFullName: "Dana Outsider", BuyerOfficeName: "Elsewhere Realty" }));
    const [full] = await db.select().from(member).where(eq(member.MemberKey, listingAgent.MemberKey));
    const file = (await searchExport(full, { city: created.City, statuses: ["Closed"] } as never, "agent"))!;
    const row = file.rows[0];
    expect([row[file.columns.indexOf("BuyerAgentFullName")], row[file.columns.indexOf("BuyerOfficeName")]]).toEqual(["Dana Outsider", "Elsewhere Realty"]);
    expect((await searchExport(full, { city: created.City, statuses: ["Closed"] } as never, "client"))!.columns).not.toContain("BuyerAgentFullName");
  });
});
