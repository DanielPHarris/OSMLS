/*
 * Listings leaving the market when their agreements end (rehearsal scenario
 * O5): what OSMLS expires by itself and how it records it, what it leaves
 * alone, the rules as settings and what a change of rule reaches, and what it
 * tells listing agents. Runs against the test database.
 */
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { historyTransactional, listingAgreement, member, property, type Member } from "../src/db/schema";
import { agreementsNeedingAttention, expireListings, getExpirationHistory, getExpirationSettingsForAdmin, saveExpirationSettings, sendExpiryNotices } from "../src/lib/expiration";
import { addDays, latestExpirationSettings, reachesFrom, startOfDay, type ExpirationSettings } from "../src/lib/expiration-rules";
import { addDocument, removeDocument } from "../src/lib/documents";
import { addPhoto, agreementEnded, createListing, getHistory, mlsDate, orderPhotos, removePhoto, updateListing } from "../src/lib/listings";
import type { Mail } from "../src/lib/mail";
import { MailError } from "../src/lib/mail";
import { currentSettings } from "../src/lib/market-time";
import { SCHEDULED_TASKS, runScheduled } from "../src/lib/operations";

let agent: Member;
let other: Member;
let staff: Member;
let today: string;
let timeZone: string;
let serial = 0;
const run = Date.now();
const DAY = 86_400_000;
const d = (offset: number) => addDays(today, offset);
const longAgo = () => new Date(Date.now() - 60 * DAY);

const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: d(-90), ExpirationDate: d(-1),
  StreetNumber: "1", StreetName: `Expiry Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999", BedroomsTotal: "3", BathroomsTotalInteger: "2",
  ...changes,
});
/** A listing entered two months ago, in the status given, whose agreement ends on `ends`. */
async function listing(ends: string, status = "Active") {
  const street = { StreetNumber: String(++serial) };
  const first = status === "Coming Soon" ? "Coming Soon" : "Active";
  const made = await createListing(agent, fields({ ...street, StandardStatus: first, ExpirationDate: ends }), { at: longAgo() });
  if (status !== first) await updateListing(agent, made.ListingKey, fields({ ...street, StandardStatus: status, ExpirationDate: ends }), null, { at: new Date(Date.now() - 50 * DAY) });
  return { key: made.ListingKey, id: made.ListingId, edit: (changes: Record<string, unknown> = {}) => fields({ ...street, StandardStatus: status, ExpirationDate: ends, ...changes }) };
}
const now = (daysOn = 0) => new Date(Date.now() + daysOn * DAY);
const read = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0];
const statusOf = async (key: string) => (await read(key)).StandardStatus;
const bySystem = async (key: string) => (await getHistory(key)).filter((h) => h.entry.OsmlsChangedBySystem).map((h) => h.entry);
const defaults = { days: { "Coming Soon": "0", Active: "0", Hold: "0", Withdrawn: "0" }, noticeDays: "7" };
const setRules = async (raw: { days?: Record<string, unknown>; noticeDays?: unknown }, reason = "For the test") =>
  saveExpirationSettings(staff, raw, (await latestExpirationSettings()).version, reason);
/**
 * Makes the rules as they stand long-standing. A rule reaches only agreements
 * that run out after it was saved, and in a test both happen in the same
 * minute: this puts the saving of every version so far forty days back.
 */
const longStanding = () => db.execute(sql`update "OsmlsExpirationSettings" set "ModificationTimestamp" = now() - interval '40 days' + "Version" * interval '1 second'`);

beforeAll(async () => {
  const members = await db.select().from(member);
  const byId = (id: string) => members.find((m) => m.MemberMlsId === id)!;
  agent = byId("AG1001");
  other = byId("AG2001");
  staff = byId("ST0001");
  today = await mlsDate(new Date());
  timeZone = (await currentSettings()).timeZone;
  await setRules(defaults);
  await longStanding();
});
afterAll(async () => {
  await setRules(defaults, "Back to the starting rules");
  await pool.end();
});

describe("the beginning of a day in the MLS's time zone", () => {
  it("is midnight there, through the clock changes, and the first moment of a day that has no midnight", () => {
    expect(startOfDay("2026-12-19", "America/Los_Angeles").toISOString()).toBe("2026-12-19T08:00:00.000Z");
    expect(startOfDay("2026-07-01", "America/Los_Angeles").toISOString()).toBe("2026-07-01T07:00:00.000Z");
    // The days the clocks change: midnight is still under the old offset.
    expect(startOfDay("2026-03-08", "America/Los_Angeles").toISOString()).toBe("2026-03-08T08:00:00.000Z");
    expect(startOfDay("2026-11-01", "America/Los_Angeles").toISOString()).toBe("2026-11-01T07:00:00.000Z");
    expect(startOfDay("2026-03-09", "America/Los_Angeles").toISOString()).toBe("2026-03-09T07:00:00.000Z");
    expect(startOfDay("2026-06-15", "UTC").toISOString()).toBe("2026-06-15T00:00:00.000Z");
    expect(startOfDay("2026-06-15", "Asia/Kolkata").toISOString()).toBe("2026-06-14T18:30:00.000Z");
    // In São Paulo on this day the clocks went from midnight straight to one o'clock.
    expect(startOfDay("2018-11-04", "America/Sao_Paulo").toISOString()).toBe("2018-11-04T03:00:00.000Z");
  });
});

describe("a listing whose agreement has ended", () => {
  it("leaves the market by itself at the end of the agreement's last day, recorded as OSMLS's own act under a named rule", async () => {
    const active = await listing(d(-1));
    const hold = await listing(d(-1), "Hold");
    const withdrawn = await listing(d(-1), "Withdrawn");
    const comingSoon = await listing(d(-1), "Coming Soon");
    const endsToday = await listing(d(0));
    const pending = await listing(d(-1), "Pending");
    const underContract = await listing(d(-1), "Active Under Contract");
    const noDate = await listing(d(-1));
    await db.delete(listingAgreement).where(eq(listingAgreement.ListingKey, noDate.key));
    const before = await read(active.key);

    const at = now();
    const first = await expireListings({ now: at });
    expect(first.failed).toBe(0);
    expect(first.expired).toBeGreaterThanOrEqual(4);

    for (const l of [active, hold, withdrawn, comingSoon]) expect([l.id, await statusOf(l.key)]).toEqual([l.id, "Expired"]);
    // Its last day is not over; a sale in progress is not ended by a date; and with no date there is nothing to go by.
    expect(await statusOf(endsToday.key)).toBe("Active");
    expect(await statusOf(pending.key)).toBe("Pending");
    expect(await statusOf(underContract.key)).toBe("Active Under Contract");
    expect(await statusOf(noDate.key)).toBe("Active");

    // Dated to the end of the agreement's last day, however late it was done; the record says it was touched now.
    const after = await read(active.key);
    expect(after.StatusChangeTimestamp.toISOString()).toBe(startOfDay(today, timeZone).toISOString());
    expect(after.ModificationTimestamp.getTime()).toBe(at.getTime());
    expect(after.ModificationTimestamp.getTime()).toBeGreaterThan(before.ModificationTimestamp.getTime());
    const version = (await latestExpirationSettings()).version;
    expect(await bySystem(active.key)).toEqual([
      expect.objectContaining({
        FieldName: "StandardStatus", PreviousValue: "Active", NewValue: "Expired", ChangeType: "Expired",
        ChangedByMemberKey: null, ChangedByMemberID: null, OsmlsStaffCorrection: false,
        OsmlsRule: `Listing agreement ended ${d(-1)}. A listing that is Active expires at the end of that day.`, OsmlsRuleVersion: version,
        ModificationTimestamp: startOfDay(today, timeZone),
      }),
    ]);
    expect((await bySystem(hold.key))[0].OsmlsRule).toBe(`Listing agreement ended ${d(-1)}. A listing that is Hold expires at the end of that day.`);
    // The person's changes before it are untouched, and read as theirs.
    expect((await getHistory(active.key)).filter((h) => !h.entry.OsmlsChangedBySystem).every((h) => h.changedByName === agent.MemberFullName)).toBe(true);

    // Run again, it does nothing more.
    await expireListings({ now: now() });
    expect(await bySystem(active.key)).toHaveLength(1);
    // The day after, the one that ended today goes too.
    await expireListings({ now: now(1) });
    expect(await statusOf(endsToday.key)).toBe("Expired");
    expect((await read(endsToday.key)).StatusChangeTimestamp.toISOString()).toBe(startOfDay(d(1), timeZone).toISOString());
  });

  it("is dated to when the agreement ran out, though OSMLS gets to it days late", async () => {
    const late = await listing(d(-1));
    const at = now(3);
    await expireListings({ now: at });
    const after = await read(late.key);
    expect(after.StatusChangeTimestamp.toISOString()).toBe(startOfDay(today, timeZone).toISOString());
    expect(after.ModificationTimestamp.getTime()).toBe(at.getTime());
    // And a listing cannot be moved, even by staff, into a status it would at once expire from.
    const stuck = await listing(d(-1), "Pending");
    await expect(updateListing(staff, stuck.key, stuck.edit({ StandardStatus: "Hold" }), "Put on hold")).rejects.toMatchObject({ fieldErrors: { ExpirationDate: expect.stringContaining("Extend it before the listing goes to Hold.") } });
    const rows = await db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, late.key)).orderBy(asc(historyTransactional.ModificationTimestamp), asc(historyTransactional.OsmlsSequence));
    expect(rows.filter((h) => h.FieldName === "StandardStatus").map((h) => h.NewValue)).toEqual(["Active", "Expired"]);
  });

  it("are all reached in one run, however many the rules leave alone and however they are read", async () => {
    // Left alone: pending, and so never expiring. Due: three, among them.
    for (let i = 0; i < 4; i++) await listing(d(-9), "Pending");
    const due = [await listing(d(-8)), await listing(d(-3)), await listing(d(-1), "Hold")];
    // Read one at a time, so that a listing left alone, or one that could not be done, would stand in the way if it could.
    const run = await expireListings({ now: now(), pageSize: 1 });
    expect(run.more).toBe(false);
    expect(run.expired).toBeGreaterThanOrEqual(3);
    for (const l of due) expect([l.id, await statusOf(l.key)]).toEqual([l.id, "Expired"]);
    // Nothing is left for a second run.
    expect((await expireListings({ now: now(), pageSize: 1 })).expired).toBe(0);
  });

  it("is left on the market when the agreement was extended, or the listing moved to a sale in progress, before OSMLS got to it", async () => {
    const extended = await listing(d(-1));
    const sold = await listing(d(-1));
    await updateListing(staff, extended.key, extended.edit({ ExpirationDate: d(60) }), "Extension signed before it ended; entered late");
    await updateListing(staff, sold.key, sold.edit({ StandardStatus: "Pending" }), "Offer accepted before it ended; entered late");
    await expireListings({ now: now() });
    expect(await statusOf(extended.key)).toBe("Active");
    expect(await statusOf(sold.key)).toBe("Pending");
    expect(await bySystem(extended.key)).toEqual([]);
  });

  it("can no longer be changed by its agent from the moment it ran out, before OSMLS has marked it", async () => {
    const l = await listing(d(-1));
    expect(await statusOf(l.key)).toBe("Active");
    await expect(updateListing(agent, l.key, l.edit({ ListPrice: "480000" }))).rejects.toThrow(`This listing's agreement ended on ${d(-1)}, so the listing is expiring and can no longer be changed. If the agreement was extended, ask MLS staff.`);
    await expect(updateListing(agent, l.key, l.edit({ ExpirationDate: d(30) }))).rejects.toThrow("ask MLS staff");
    expect((await read(l.key)).ListPrice).toBe(500000);
    // On its last day it is still the agent's to change, and to extend.
    const lastDay = await listing(d(0));
    await updateListing(agent, lastDay.key, lastDay.edit({ ListPrice: "490000", ExpirationDate: d(30) }));
    // Staff can still correct the one that ran out, and an extension by them keeps it on the market.
    await updateListing(staff, l.key, l.edit({ ExpirationDate: d(30) }), "Extension signed in time");
    await expireListings({ now: now() });
    expect(await statusOf(l.key)).toBe("Active");
    await updateListing(agent, l.key, l.edit({ ExpirationDate: d(30), ListPrice: "480000" }));
  });

  it("keeps its photos and documents as they are too: nothing about it is its agent's to change", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    const pdf = new TextEncoder().encode("%PDF-1.4\n% expiry test\n%%EOF\n");
    const l = await listing(d(30));
    const photo = await addPhoto(agent, l.key, jpeg);
    const second = await addPhoto(agent, l.key, jpeg);
    const document = await addDocument(agent, l.key, { bytes: pdf, name: "Agreement.pdf", permission: "Agent Only" });
    // The agreement in fact ended yesterday; staff enter that. OSMLS has not yet marked the listing.
    await updateListing(staff, l.key, l.edit({ ExpirationDate: d(-1) }), "Agreement ended yesterday; entered late");
    expect(await statusOf(l.key)).toBe("Active");
    const ended = agreementEnded(d(-1));
    await expect(addPhoto(agent, l.key, jpeg)).rejects.toThrow(ended);
    await expect(removePhoto(agent, photo.MediaKey)).rejects.toThrow(ended);
    await expect(orderPhotos(agent, l.key, [second.MediaKey, photo.MediaKey], [[photo.MediaKey, second.MediaKey]])).rejects.toThrow(ended);
    await expect(addDocument(agent, l.key, { bytes: pdf, name: "Another.pdf", permission: "Agent Only" })).rejects.toThrow(ended);
    await expect(removeDocument(agent, document.MediaKey)).rejects.toThrow(ended);
    const { media } = await import("../src/db/schema");
    expect(await db.select().from(media).where(eq(media.ResourceRecordKey, l.key))).toHaveLength(3);
    // MLS staff still can, as a correction with a reason.
    await removePhoto(staff, second.MediaKey, "Removed at the seller's request");
    await expect(removePhoto(staff, photo.MediaKey)).rejects.toThrow("A staff correction needs a reason.");
    expect(await db.select().from(media).where(eq(media.ResourceRecordKey, l.key))).toHaveLength(2);
  });

  it("does not go back to a status it would at once expire from: the agreement is extended first", async () => {
    const pending = await listing(d(-1), "Pending");
    // The sale fell through after the agreement's date.
    expect(await pending.edit && (await updateListing(agent, pending.key, pending.edit({ StandardStatus: "Active" })).then(() => ({}), (e) => e.fieldErrors))).toEqual({
      ExpirationDate: `The listing agreement ended on ${d(-1)}. Extend it before the listing goes to Active.`,
    });
    expect(await statusOf(pending.key)).toBe("Pending");
    await updateListing(agent, pending.key, pending.edit({ StandardStatus: "Active", ExpirationDate: d(45) }));
    expect(await statusOf(pending.key)).toBe("Active");
    // The same for staff putting an expired listing back.
    const expired = await listing(d(-1));
    await expireListings({ now: now() });
    expect(await statusOf(expired.key)).toBe("Expired");
    await expect(updateListing(staff, expired.key, expired.edit({ StandardStatus: "Active" }), "Extension found")).rejects.toMatchObject({ fieldErrors: { ExpirationDate: expect.stringContaining("Extend it before the listing goes to Active.") } });
    await updateListing(staff, expired.key, expired.edit({ StandardStatus: "Active", ExpirationDate: d(45) }), "Extension found");
    await expireListings({ now: now() });
    expect(await statusOf(expired.key)).toBe("Active");
    // An agent may still mark a listing Expired by hand, as before.
    const byHand = await listing(d(30));
    await updateListing(agent, byHand.key, byHand.edit({ StandardStatus: "Expired", ExpirationDate: d(30) }));
    expect(await bySystem(byHand.key)).toEqual([]);
  });
});

describe("the rules, as settings", () => {
  it("are changed by staff who manage settings, with a reason, each change a new version on record", async () => {
    const before = await latestExpirationSettings();
    expect(before).toMatchObject({ expiresAfterDays: { "Coming Soon": 0, Active: 0, Hold: 0, Withdrawn: 0 }, noticeDays: 7 });
    expect(before.expiresAfterDays).not.toHaveProperty("Pending");
    const noSettings = { ...staff, OsmlsCapabilities: staff.OsmlsCapabilities.filter((c) => c !== "settings") };
    for (const who of [agent, null, noSettings, { ...staff, MemberStatus: "Inactive" }]) {
      await expect(saveExpirationSettings(who as Member | null, defaults, before.version, "No")).rejects.toThrow("Not found.");
      expect(await getExpirationSettingsForAdmin(who as Member | null)).toBeNull();
      expect(await getExpirationHistory(who as Member | null)).toBeNull();
    }
    const refused = (raw: Parameters<typeof saveExpirationSettings>[1], reason: unknown = "Why") => saveExpirationSettings(staff, raw, before.version, reason).then(() => ({}), (e) => e.fieldErrors);
    expect(await refused({ days: { Active: "soon", Hold: "1.5", Withdrawn: "-1", Pending: "366" }, noticeDays: "" })).toEqual({
      "days.Active": "Active: enter a whole number of days.", "days.Hold": "Hold: enter a whole number of days.", "days.Withdrawn": "Withdrawn: enter a whole number of days.",
      "days.Pending": "Pending: enter 365 days or fewer.", noticeDays: "Enter a number of days, or 0 for no warning.",
    });
    expect(await refused({ ...defaults, noticeDays: "61" })).toEqual({ noticeDays: "Warning: enter 60 days or fewer." });
    expect(await refused({ ...defaults, noticeDays: "10" }, " ")).toEqual({ reason: "A reason is required." });
    // Saying what is already so makes no new version.
    expect((await saveExpirationSettings(staff, defaults, before.version, "Nothing new")).version).toBe(before.version);

    const next = await saveExpirationSettings(staff, { days: { ...defaults.days, Withdrawn: "2", "Active Under Contract": "0" }, noticeDays: "14" }, before.version, "Board decision of the test");
    expect(next).toMatchObject({ version: before.version + 1, expiresAfterDays: { Withdrawn: 2, "Active Under Contract": 0 }, noticeDays: 14 });
    // Typed over the version before: refused, not silently undone.
    await expect(saveExpirationSettings(staff, defaults, before.version, "Out of date")).rejects.toThrow("Someone else changed these rules while you were editing.");
    const [latest] = (await getExpirationHistory(staff))!;
    expect(latest).toMatchObject({ version: next.version, by: staff.MemberFullName, reason: "Board decision of the test" });
    expect(latest.changes).toEqual([
      { label: "Active Under Contract", previous: "Never", next: "At the end of the agreement's last day" },
      { label: "Withdrawn", previous: "At the end of the agreement's last day", next: "2 days after the agreement's last day" },
      { label: "Warning to the listing agent", previous: "7 days before", next: "14 days before" },
    ]);
    await setRules(defaults);
    await longStanding();
  });

  it("wait the days a status is given, and say so in the rule recorded", async () => {
    const withdrawn = await listing(d(-1), "Withdrawn");
    await setRules({ days: { ...defaults.days, Withdrawn: "2" }, noticeDays: "7" });
    await longStanding();
    try {
      await expireListings({ now: now() });
      expect(await statusOf(withdrawn.key)).toBe("Withdrawn");
      await expireListings({ now: now(1) });
      expect(await statusOf(withdrawn.key)).toBe("Withdrawn");
      await expireListings({ now: now(2) });
      expect(await statusOf(withdrawn.key)).toBe("Expired");
      expect((await read(withdrawn.key)).StatusChangeTimestamp.toISOString()).toBe(startOfDay(d(2), timeZone).toISOString());
      expect((await bySystem(withdrawn.key))[0]).toMatchObject({ OsmlsRule: `Listing agreement ended ${d(-1)}. A listing that is Withdrawn expires 2 days after that.`, OsmlsRuleVersion: (await latestExpirationSettings()).version });
    } finally {
      await setRules(defaults);
      await longStanding();
    }
  });

  it("reach an agreement only if it ended after the rule was made, however many days the rule then waits", async () => {
    // Pending listings are exempt. This one's agreement ended two days ago.
    const before = await listing(d(-2), "Pending");
    const after = await listing(d(0), "Pending");
    const changed = await setRules({ days: { ...defaults.days, Pending: "7" }, noticeDays: "7" }, "Pending listings now expire a week after");
    try {
      // The rule reaches agreements that end today or later, in the MLS's time zone, and no earlier.
      expect(reachesFrom(changed, "Pending", timeZone)).toBe(today);
      // A week on, the day the rule would have taken the first: it is left alone, and stays so.
      for (const days of [5, 6, 7, 40]) await expireListings({ now: now(days) });
      expect(await statusOf(before.key)).toBe("Pending");
      expect(await bySystem(before.key)).toEqual([]);
      // The one whose agreement ended after the rule was made went a week after it ended, dated to then.
      expect(await statusOf(after.key)).toBe("Expired");
      expect((await read(after.key)).StatusChangeTimestamp.toISOString()).toBe(startOfDay(d(8), timeZone).toISOString());
      const waiting = await listing(d(0), "Pending");
      await expireListings({ now: now(7) });
      expect(await statusOf(waiting.key)).toBe("Pending");
      await expireListings({ now: now(8) });
      expect(await statusOf(waiting.key)).toBe("Expired");
    } finally {
      await setRules(defaults);
      await longStanding();
    }
  });

  it("reach from the day a rule was made, or the day before if it was made on the stroke of midnight", () => {
    const made = (at: string): ExpirationSettings => ({ version: 2, savedAt: new Date(at), expiresAfterDays: { Pending: 7 }, inForceSince: { Pending: new Date(at) }, noticeDays: 7 });
    // Made at noon on the 12th in Los Angeles: an agreement dated the 12th ends that night, after the rule. One dated the 11th had ended.
    expect(reachesFrom(made("2026-12-12T20:00:00Z"), "Pending", "America/Los_Angeles")).toBe("2026-12-12");
    // Made at the very moment the 12th began, which is the moment an agreement dated the 11th ends.
    expect(reachesFrom(made("2026-12-12T08:00:00Z"), "Pending", "America/Los_Angeles")).toBe("2026-12-11");
    expect(reachesFrom(made("2026-12-12T08:00:00Z"), "Active", "America/Los_Angeles")).toBeNull();
  });

  it("go on reaching what they reached when something else about them is changed", async () => {
    // Its agreement ran out last night, and OSMLS has not got to it yet. Meanwhile staff change the days of warning.
    const waiting = await listing(d(-1));
    await setRules({ ...defaults, noticeDays: "10" }, "A longer warning");
    try {
      const rules = await latestExpirationSettings();
      expect(rules.inForceSince.Active!.getTime()).toBeLessThan(rules.savedAt.getTime());
      await expireListings({ now: now() });
      expect(await statusOf(waiting.key)).toBe("Expired");
      expect((await bySystem(waiting.key))[0].OsmlsRuleVersion).toBe(rules.version);
    } finally {
      await setRules(defaults);
      await longStanding();
    }
  });

  it("never reach back: a listing already past its date when a rule changes is left as it is", async () => {
    // Pending listings do not expire. These two are pending, one past its date and one whose agreement ends today.
    const alreadyPast = await listing(d(-5), "Pending");
    const endsToday = await listing(d(0), "Pending");
    await expireListings({ now: now() });
    expect([await statusOf(alreadyPast.key), await statusOf(endsToday.key)]).toEqual(["Pending", "Pending"]);

    const changed = await setRules({ days: { ...defaults.days, Pending: "0" }, noticeDays: "7" }, "Pending listings now expire");
    try {
      // The moment the rule is saved, and for as long as anyone likes afterwards, the one already past is not touched.
      for (const days of [0, 1, 30]) await expireListings({ now: now(days) });
      expect(await statusOf(alreadyPast.key)).toBe("Pending");
      expect(await bySystem(alreadyPast.key)).toEqual([]);
      // The one whose agreement ended after the rule was saved is expired by it, under the new version.
      expect(await statusOf(endsToday.key)).toBe("Expired");
      expect((await bySystem(endsToday.key))[0]).toMatchObject({ PreviousValue: "Pending", OsmlsRuleVersion: changed.version, OsmlsRule: `Listing agreement ended ${d(0)}. A listing that is Pending expires at the end of that day.` });
      // Its agent is not shut out of the one left behind, as they would be from one that is expiring.
      await updateListing(agent, alreadyPast.key, alreadyPast.edit({ ExpirationDate: d(40) }));
      // Staff are shown it, to deal with by hand.
      const left = await listing(d(-5), "Pending");
      const shown = (await agreementsNeedingAttention(staff))!;
      expect(shown.pastDate.map((r) => r.ListingKey)).toContain(left.key);
      expect(shown.byStatus.Pending).toBeGreaterThanOrEqual(1);
    } finally {
      await setRules(defaults);
      await longStanding();
    }
    // Making a status exempt again leaves alone what the stricter rule would have taken.
    const stillPending = await listing(d(-1), "Pending");
    await expireListings({ now: now(1) });
    expect(await statusOf(stillPending.key)).toBe("Pending");
  });
});

describe("what staff are shown", () => {
  it("is every open listing past its date, with no date, or with no agent able to act, and is for staff alone", async () => {
    const pending = await listing(d(-3), "Pending");
    const noDate = await listing(d(30));
    await db.delete(listingAgreement).where(eq(listingAgreement.ListingKey, noDate.key));
    const orphan = await listing(d(30));
    // Its listing agent is no longer in the office that holds it, nor in that office's brokerage.
    await db.update(property).set({ ListAgentKey: other.MemberKey }).where(eq(property.ListingKey, orphan.key));
    const fine = await listing(d(30));

    expect(await agreementsNeedingAttention(agent)).toBeNull();
    expect(await agreementsNeedingAttention(null)).toBeNull();
    const shown = (await agreementsNeedingAttention(staff, 10_000))!;
    const keys = (rows: { ListingKey: string }[]) => rows.map((r) => r.ListingKey);
    expect(keys(shown.pastDate)).toContain(pending.key);
    expect(keys(shown.noDate)).toContain(noDate.key);
    expect(keys(shown.noAgent)).toContain(orphan.key);
    for (const list of [shown.pastDate, shown.noDate, shown.noAgent]) expect(keys(list)).not.toContain(fine.key);
    expect(shown.pastDate.find((r) => r.ListingKey === pending.key)).toMatchObject({ StandardStatus: "Pending", ExpirationDate: d(-3), agentWithBrokerage: true });
    expect((await agreementsNeedingAttention(staff, 1))!.pastDate).toHaveLength(1);
    expect(shown.counts.pastDate).toBeGreaterThanOrEqual(shown.pastDate.length);
  });
});

describe("telling the listing agent", () => {
  const collect = () => {
    const sent: Mail[] = [];
    return { sent, send: async (m: Mail) => void sent.push(m), about: (id: string) => sent.filter((m) => m.subject.includes(id)) };
  };

  it("warns once, the set number of days before, and again for a new date after an extension", async () => {
    const soon = await listing(d(5));
    const later = await listing(d(30));
    const pending = await listing(d(5), "Pending");
    const mail = collect();
    const first = await sendExpiryNotices({ now: now(), send: mail.send });
    expect(first.failed).toBe(0);
    expect(mail.about(soon.id)).toHaveLength(1);
    expect(mail.about(soon.id)[0]).toMatchObject({ to: agent.MemberEmail, subject: `Listing ${soon.id}: the listing agreement ends on ${d(5)}` });
    expect(mail.about(soon.id)[0].text).toContain("At the end of that day the listing will be marked Expired and will leave the market.");
    expect(mail.about(soon.id)[0].text).toContain(`/listings/${soon.key}`);
    // Not yet within the warning, and a sale in progress does not expire.
    expect(mail.about(later.id)).toEqual([]);
    expect(mail.about(pending.id)).toEqual([]);
    await sendExpiryNotices({ now: now(1), send: mail.send });
    expect(mail.about(soon.id)).toHaveLength(1);

    // Extended: nothing more until the new date comes near, then one warning about it.
    await updateListing(agent, soon.key, soon.edit({ ExpirationDate: d(40) }));
    await sendExpiryNotices({ now: now(2), send: mail.send });
    expect(mail.about(soon.id)).toHaveLength(1);
    await sendExpiryNotices({ now: now(34), send: mail.send });
    expect(mail.about(soon.id).map((m) => m.subject)).toEqual([`Listing ${soon.id}: the listing agreement ends on ${d(5)}`, `Listing ${soon.id}: the listing agreement ends on ${d(40)}`]);
  });

  it("tells them once when OSMLS has expired the listing, tries again if the mail was not taken, and sends nothing where there is no one to tell", async () => {
    const expired = await listing(d(-1));
    const orphan = await listing(d(-1));
    const orphanSoon = await listing(d(3));
    for (const l of [orphan, orphanSoon]) await db.update(property).set({ ListAgentKey: other.MemberKey }).where(eq(property.ListingKey, l.key));
    await expireListings({ now: now() });
    expect([await statusOf(expired.key), await statusOf(orphan.key)]).toEqual(["Expired", "Expired"]);

    // The mail server refuses: nothing is marked as told.
    const refusing = await sendExpiryNotices({ now: now(), send: async () => Promise.reject(new MailError("no", new Error("refused"))) });
    expect(refusing.failed).toBeGreaterThanOrEqual(1);
    const mail = collect();
    await sendExpiryNotices({ now: now(), send: mail.send });
    expect(mail.about(expired.id)).toHaveLength(1);
    expect(mail.about(expired.id)[0]).toMatchObject({ to: agent.MemberEmail, subject: `Listing ${expired.id} has expired` });
    expect(mail.about(expired.id)[0].text).toContain(`ended on ${d(-1)}, and the listing has been marked Expired`);
    await sendExpiryNotices({ now: now(), send: mail.send });
    expect(mail.about(expired.id)).toHaveLength(1);
    // The agent named on these is not with the brokerage that holds them: the date is not theirs to be told.
    expect(mail.about(orphan.id)).toEqual([]);
    expect(mail.about(orphanSoon.id)).toEqual([]);
    expect(mail.sent.every((m) => m.to === agent.MemberEmail || !m.subject.includes(`${run}`))).toBe(true);
  });

  it("sends no warning when the rules say none, and nothing at all when email is not set up", async () => {
    const soon = await listing(d(2));
    await setRules({ ...defaults, noticeDays: "0" });
    try {
      const mail = collect();
      await sendExpiryNotices({ now: now(), send: mail.send });
      expect(mail.about(soon.id)).toEqual([]);
    } finally {
      await setRules(defaults);
      await longStanding();
    }
    const smtp = process.env.SMTP_URL;
    delete process.env.SMTP_URL;
    try {
      expect(await sendExpiryNotices({ now: now() })).toEqual({ warned: 0, told: 0, noOne: 0, failed: 0 });
    } finally {
      process.env.SMTP_URL = smtp;
    }
  });
});

describe("the scheduled command", () => {
  it("expires listings and tells their agents before anything else it does", () => {
    expect(SCHEDULED_TASKS.slice(0, 3).map((t) => t.name)).toEqual(["Expire listings", "Tell agents of expiring listings", "Send alerts"]);
  });

  it("run as it is run every hour, expires a listing whose agreement has ended, tells its agent, and records both tasks", async () => {
    const l = await listing(d(-1));
    const sent: Mail[] = [];
    const run = await runScheduled({ now: now(), send: async (m) => void sent.push(m), tasks: SCHEDULED_TASKS.slice(0, 2) });
    expect(run.tasks.map((t) => [t.name, t.outcome])).toEqual([["Expire listings", "Succeeded"], ["Tell agents of expiring listings", "Succeeded"]]);
    expect(run.tasks[0].detail).toMatch(/^\d+ expired, \d+ left as they are/);
    expect(await statusOf(l.key)).toBe("Expired");
    expect((await bySystem(l.key))[0]).toMatchObject({ NewValue: "Expired", OsmlsRule: expect.stringContaining(`Listing agreement ended ${d(-1)}`) });
    expect(sent.filter((m) => m.subject === `Listing ${l.id} has expired`).map((m) => m.to)).toEqual([agent.MemberEmail]);
  });
});
