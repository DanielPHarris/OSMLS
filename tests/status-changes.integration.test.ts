/*
 * Who may make each change of a listing's status, as a setting: what an
 * installation begins with, who may change the setting and how that is
 * recorded, and that each level is held to on the server, both ways. Runs
 * against the test database.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { member, property, statusChangeSettings, type Member, type Office } from "../src/db/schema";
import { createListing, getHistory, mlsDate, updateListing } from "../src/lib/listings";
import { createMember, setCapabilities } from "../src/lib/members";
import { createOffice } from "../src/lib/offices";
import { givePosition } from "../src/lib/positions";
import { DEFAULT_STATUS_CHANGE_RULES, whoMayChange } from "../src/lib/rules/status";
import { SettingsMovedOn } from "../src/lib/settings";
import { STATUS_CHANGES, changeName, getStatusChangeHistory, getStatusChangeSettingsForAdmin, latestStatusChangeSettings, saveStatusChangeSettings } from "../src/lib/status-changes";

const run = Date.now();
let staff: Member;
let today: string;
let serial = 0;
const smtp = process.env.SMTP_URL;

const add = async (in_: Office | null, role: "agent" | "brokerage" | "staff" = "agent") => {
  const n = ++serial;
  return (
    await createMember(staff, { firstName: "Status", lastName: `Member${n}`, email: `status-${run}-${n}@osmls.example`, memberId: `ZS${run}-${n}`, role, officeKey: in_?.OfficeKey ?? "", phone: "" })
  ).member;
};
const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "400000", ListingContractDate: "2026-01-15",
  StreetNumber: "12", StreetName: `Status Test Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999", BedroomsTotal: "3", BathroomsTotalInteger: "2",
  ...changes,
});
const listing = async (agent: Member) => {
  const StreetNumber = String(++serial);
  const made = await createListing(agent, fields({ StreetNumber, ExpirationDate: "2999-12-31" }));
  return { key: made.ListingKey, to: (status: string, more: Record<string, unknown> = {}) => fields({ StreetNumber, StandardStatus: status, ...more }) };
};
const statusOf = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0].StandardStatus;
/** The whole form, as the screen sends it: every change named, with these ones different from the rules given. */
const form = (rules: Parameters<typeof whoMayChange>[0], differing: Record<string, string> = {}) =>
  ({ ...Object.fromEntries(STATUS_CHANGES.map(([from, to]) => [changeName(from, to), whoMayChange(rules, from, to)])), ...differing }) as Record<string, unknown>;
const set = async (differing: Record<string, string>, reason = "For the test") => {
  const now = await latestStatusChangeSettings();
  return saveStatusChangeSettings(staff, form(now.rules, differing), now.version, reason);
};
const asShipped = async () => {
  const now = await latestStatusChangeSettings();
  await saveStatusChangeSettings(staff, form(DEFAULT_STATUS_CHANGE_RULES), now.version, "Back to the rules as shipped");
};

let office: Office;
let agent: Member, colleague: Member, manager: Member, administrator: Member, agentAndManager: Member;

beforeAll(async () => {
  delete process.env.SMTP_URL;
  staff = (await db.select().from(member)).find((m) => m.MemberMlsId === "ST0001")!;
  today = await mlsDate(new Date());
  office = await createOffice(staff, { name: `Zz Status ${run}`, officeId: `ZS${run}`, phone: "", city: "", state: "", mainOfficeKey: "" });
  [agent, colleague, manager, agentAndManager] = [await add(office), await add(office), await add(office), await add(office)];
  administrator = await add(office, "brokerage");
  const give = (who: Member, held: string) => givePosition(staff, { memberKey: who.MemberKey, position: held, officeKey: office.OfficeKey }, "Appointed");
  await give(manager, "Manager");
  await give(agentAndManager, "Manager");
  await give(administrator, "Administrator");
});
afterAll(async () => {
  await asShipped();
  process.env.SMTP_URL = smtp;
  await db.execute(sql`update "Member" set "MemberStatus" = 'Inactive' where "MemberMlsId" like ${`ZS${run}-%`}`);
  await pool.end();
});

describe("the setting an installation begins with", () => {
  it("is what a listing agent could change before it was a setting, so that an upgrade changes nothing", async () => {
    const [first] = await db.select().from(statusChangeSettings).where(eq(statusChangeSettings.Version, 1));
    expect(first.Rules).toEqual(DEFAULT_STATUS_CHANGE_RULES);
    expect([first.ChangedByMemberKey, first.Reason]).toEqual([null, null]);
  });

  it("lets the agent, and anyone with a position over the listing, make those changes and no others", async () => {
    await asShipped();
    for (const who of [agent, manager, administrator]) {
      const made = await listing(agent);
      await updateListing(who, made.key, made.to("Pending"));
      expect(await statusOf(made.key)).toBe("Pending");
    }
    const made = await listing(agent);
    for (const who of [agent, manager, administrator])
      await expect(updateListing(who, made.key, made.to("Closed", { ClosePrice: "400000", CloseDate: today, OsmlsBuyerRepresentation: "No agent" }))).rejects.toMatchObject({
        fieldErrors: { StandardStatus: "A listing cannot go from Active to Closed. Only MLS staff can make that change." },
      });
    await expect(updateListing(colleague, made.key, made.to("Pending"))).rejects.toThrow("Only the listing agent, someone with a position over it");
    expect(await statusOf(made.key)).toBe("Active");
  });
});

describe("changing the setting", () => {
  it("is for staff who hold Manage settings, with a reason, saying every change, on the version they were shown", async () => {
    await asShipped();
    const now = await latestStatusChangeSettings();
    const wanted = form(now.rules, { "Active to Withdrawn": "Office" });
    const limited = await add(null, "staff");
    await setCapabilities(staff, limited.MemberKey, ["members", "offices"], "For the test");
    const [withoutSettings] = await db.select().from(member).where(eq(member.MemberKey, limited.MemberKey));
    for (const who of [agent, manager, null, withoutSettings]) {
      await expect(saveStatusChangeSettings(who, wanted, now.version, "No")).rejects.toThrow("Not found.");
      expect(await getStatusChangeSettingsForAdmin(who)).toBeNull();
      expect(await getStatusChangeHistory(who)).toBeNull();
    }
    await expect(saveStatusChangeSettings(staff, wanted, now.version, " ")).rejects.toThrow("Give a reason.");
    const missing = Object.fromEntries(Object.entries(wanted).filter(([name]) => name !== "Active to Pending"));
    await expect(saveStatusChangeSettings(staff, missing, now.version, "Why")).rejects.toMatchObject({ fieldErrors: { "Active to Pending": "Choose Agent, Office or Staff." } });
    await expect(saveStatusChangeSettings(staff, { ...wanted, "Active to Pending": "Anyone" }, now.version, "Why")).rejects.toMatchObject({ fieldErrors: { "Active to Pending": "Choose Agent, Office or Staff." } });
    await expect(saveStatusChangeSettings(staff, wanted, now.version - 1, "Why")).rejects.toBeInstanceOf(SettingsMovedOn);
    expect((await latestStatusChangeSettings()).version).toBe(now.version);

    const saved = await saveStatusChangeSettings(staff, wanted, now.version, "Withdrawals go through the broker");
    expect(saved.version).toBe(now.version + 1);
    expect(whoMayChange(saved.rules, "Active", "Withdrawn")).toBe("Office");
    // Saved again unchanged, there is no new version.
    expect((await saveStatusChangeSettings(staff, wanted, saved.version, "Again")).version).toBe(saved.version);
    // A status where a listing has ended is not in the setting: nothing sent for it is kept.
    const sneaked = await saveStatusChangeSettings(staff, { ...wanted, "Closed to Active": "Agent" }, saved.version, "Trying");
    expect([sneaked.version, whoMayChange(sneaked.rules, "Closed", "Active")]).toEqual([saved.version, "Staff"]);
    expect((await getStatusChangeHistory(staff))![0]).toMatchObject({
      version: saved.version, by: staff.MemberFullName, reason: "Withdrawals go through the broker", changes: [{ label: "Active to Withdrawn", previous: "Agent", next: "Office" }],
    });
    // The versions before it are kept as they were.
    expect((await db.select().from(statusChangeSettings).where(eq(statusChangeSettings.Version, 1)))[0].Rules).toEqual(DEFAULT_STATUS_CHANGE_RULES);
  });
});

describe("each level, held to", () => {
  it("Office: only a responsible broker or manager with reach, recorded as made by that position", async () => {
    await asShipped();
    await set({ "Active to Withdrawn": "Office" });
    const refusal = { fieldErrors: { StandardStatus: "Only the responsible broker or a manager can change a listing from Active to Withdrawn." } };
    const made = await listing(agent);
    for (const who of [agent, administrator]) await expect(updateListing(who, made.key, made.to("Withdrawn"))).rejects.toMatchObject(refusal);
    expect(await statusOf(made.key)).toBe("Active");
    // What is still the agent's is still the agent's, and anything else in the same save is refused with it.
    await expect(updateListing(agent, made.key, made.to("Withdrawn", { ListPrice: "1" }))).rejects.toMatchObject(refusal);
    expect((await db.select().from(property).where(eq(property.ListingKey, made.key)))[0].ListPrice).toBe(400000);
    await updateListing(agent, made.key, made.to("Hold"));
    await updateListing(agent, made.key, made.to("Active"));

    await updateListing(manager, made.key, made.to("Withdrawn"));
    expect(await statusOf(made.key)).toBe("Withdrawn");
    const entry = async (key: string) => (await getHistory(key)).map((h) => h.entry).find((h) => h.FieldName === "StandardStatus" && h.NewValue === "Withdrawn")!;
    expect(await entry(made.key)).toMatchObject({ ChangedByMemberKey: manager.MemberKey, OsmlsCapacity: "Manager", OsmlsStaffCorrection: false });

    // The listing's own agent who is also a manager makes it as manager, and it says so. Their other changes are as agent.
    const own = await listing(agentAndManager);
    await updateListing(agentAndManager, own.key, own.to("Active", { ListPrice: "410000" }));
    await updateListing(agentAndManager, own.key, own.to("Withdrawn", { ListPrice: "410000" }));
    expect(await entry(own.key)).toMatchObject({ ChangedByMemberKey: agentAndManager.MemberKey, OsmlsCapacity: "Manager" });
    expect((await getHistory(own.key)).map((h) => h.entry).find((h) => h.FieldName === "ListPrice")!.OsmlsCapacity).toBeNull();
  });

  it("Staff: nobody at the brokerage, and MLS staff by correction with a reason", async () => {
    await asShipped();
    await set({ "Active to Pending": "Staff" });
    const made = await listing(agent);
    for (const who of [agent, manager, administrator])
      await expect(updateListing(who, made.key, made.to("Pending"))).rejects.toMatchObject({ fieldErrors: { StandardStatus: "A listing cannot go from Active to Pending. Only MLS staff can make that change." } });
    await expect(updateListing(staff, made.key, made.to("Pending"))).rejects.toThrow("A staff correction needs a reason.");
    await updateListing(staff, made.key, made.to("Pending"), "Under contract, entered for the agent");
    expect(await statusOf(made.key)).toBe("Pending");
  });

  it("Agent, for a change that was not the agent's before: allowed, and still checked for what the status needs", async () => {
    await asShipped();
    await set({ "Active to Closed": "Agent" });
    const made = await listing(agent);
    // The setting says who, not what a closed listing must record.
    await expect(updateListing(agent, made.key, made.to("Closed"))).rejects.toThrow("Some fields need attention.");
    expect(await statusOf(made.key)).toBe("Active");
    await updateListing(agent, made.key, made.to("Closed", { ClosePrice: "400000", CloseDate: today, OsmlsBuyerRepresentation: "No agent" }));
    expect(await statusOf(made.key)).toBe("Closed");
    // Closed is where a listing ends: no setting opens it again to anyone but staff.
    await expect(updateListing(agent, made.key, made.to("Active"))).rejects.toThrow("A listing that is Closed can only be changed by MLS staff.");
  });

  it("takes effect for the next change made, and alters no listing by being saved", async () => {
    await asShipped();
    const made = await listing(agent);
    await updateListing(agent, made.key, made.to("Withdrawn"));
    const before = (await db.select().from(property).where(eq(property.ListingKey, made.key)))[0];
    await set({ "Active to Withdrawn": "Staff", "Withdrawn to Active": "Office" });
    expect((await db.select().from(property).where(eq(property.ListingKey, made.key)))[0]).toEqual(before);
    await expect(updateListing(agent, made.key, made.to("Active"))).rejects.toMatchObject({ fieldErrors: { StandardStatus: "Only the responsible broker or a manager can change a listing from Withdrawn to Active." } });
    await asShipped();
    await updateListing(agent, made.key, made.to("Active"));
  });
});
