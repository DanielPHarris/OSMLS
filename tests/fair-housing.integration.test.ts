/*
 * Fair-housing reminders, against the test database: that whether they are
 * shown is the MLS's setting, on as installed, changed by staff who manage
 * settings with a reason and on record; and that a member can report a
 * listing as a fair-housing concern. What the reminders say is in
 * fair-housing.test.ts, which needs no database.
 */
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { fairHousingSettings, member, type Member } from "../src/db/schema";
import { withBrokerage } from "../src/lib/brokerage";
import { flagsOnListing, raiseFlag } from "../src/lib/compliance";
import { getFairHousingSettingsHistory, latestFairHousingSettings, saveFairHousingSettings } from "../src/lib/fair-housing-settings";
import { ListingError, createListing } from "../src/lib/listings";
import { FLAG_CATEGORIES } from "../src/lib/lookups";

const run = Date.now();
type Loaded = NonNullable<Awaited<ReturnType<typeof withBrokerage<Member>>>>;
let agent: Loaded;
let outsider: Loaded;
let staff: Loaded;

beforeAll(async () => {
  const members = await db.select().from(member);
  const loaded = async (id: string) => (await withBrokerage(db, members.find((m) => m.MemberMlsId === id)!))!;
  [agent, outsider, staff] = [await loaded("AG1001"), await loaded("AG2001"), await loaded("ST0001")];
});
afterAll(async () => {
  // As installed, for whatever runs next.
  await db.delete(fairHousingSettings).where(sql`"Version" > 1`);
  await pool.end();
});

describe("whether reminders are shown", () => {
  it("is on as installed", async () => {
    expect(await latestFairHousingSettings()).toEqual({ version: 1, reader: "rules", aiMonthlyLimit: 10000 });
  });

  it("is the MLS's setting, changed by staff who manage settings, with a reason and on record", async () => {
    await expect(saveFairHousingSettings(agent, "off", "", 1, "An agent trying")).rejects.toThrow("Not found.");
    await expect(saveFairHousingSettings(staff, "perhaps", "", 1, "x")).rejects.toThrow("Choose whether reminders are shown.");
    await expect(saveFairHousingSettings(staff, "off", "", 1, "")).rejects.toBeInstanceOf(ListingError);
    await expect(saveFairHousingSettings(staff, "off", "", 99, "Out of date")).rejects.toThrow(/Someone else changed this setting/);
    expect(await latestFairHousingSettings()).toMatchObject({ version: 1 });

    const off = await saveFairHousingSettings(staff, "off", "", 1, `Another tool is used ${run}`);
    expect(off).toEqual({ version: 2, reader: "off", aiMonthlyLimit: 10000 });
    // Saving what is already so changes nothing and adds no version.
    expect(await saveFairHousingSettings(staff, "off", "", 2, "Again")).toEqual(off);
    expect((await getFairHousingSettingsHistory(staff))!.map((h) => h.version)).toEqual([2, 1]);
    expect((await getFairHousingSettingsHistory(staff))![0]).toMatchObject({ reader: "off", by: staff.MemberFullName, reason: `Another tool is used ${run}` });
    expect(await getFairHousingSettingsHistory(agent)).toBeNull();

    expect(await saveFairHousingSettings(staff, "rules", "", 2, "Back on")).toEqual({ version: 3, reader: "rules", aiMonthlyLimit: 10000 });
  });
});

describe("reporting a listing", () => {
  it("can be done as a fair-housing concern, by any member", async () => {
    expect(FLAG_CATEGORIES).toContain("Fair housing");
    const listing = await createListing(agent, {
      StandardStatus: "Active", PropertyType: "Residential", ListPrice: "410000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31",
      StreetNumber: "14", StreetName: `Fair Housing Way ${run}`, City: `Reminder${run}`, StateOrProvince: "WA", PostalCode: "96575",
      BedroomsTotal: "3", BathroomsTotalInteger: "2", Latitude: "26.5", Longitude: "86.5", PublicRemarks: "Adults only.",
    });
    const flag = await raiseFlag(outsider, listing.ListingKey, { category: "Fair housing", description: `The remarks say adults only ${run}` });
    expect(flag).toMatchObject({ Category: "Fair housing", State: "Open", RaisedByMemberKey: outsider.MemberKey });
    expect((await flagsOnListing(staff, listing.ListingKey)).map((f) => f.category)).toContain("Fair housing");
  });
});
