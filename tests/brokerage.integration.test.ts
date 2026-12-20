/*
 * An agent who leaves a brokerage loses its listings: changing them, and reading
 * what only the listing agent may read. Moving between two offices of one
 * brokerage loses nothing. Runs against the test database.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { historyTransactional, member, office as officeTable, property, type Member, type Office } from "../src/db/schema";
import { brokerageKeyOf } from "../src/lib/brokerage";
import { addDocument, getDocumentForViewer } from "../src/lib/documents";
import { LEFT_BROKERAGE, addPhoto, canEdit, createListing, getListing, updateListing } from "../src/lib/listings";
import { createMember, moveMember } from "../src/lib/members";
import { createOffice, getOfficeForAdmin, setMainOffice } from "../src/lib/offices";

const run = Date.now();
let staff: Member;
let serial = 0;
const smtp = process.env.SMTP_URL;

const addOffice = async (mainOfficeKey = "") => {
  const n = ++serial;
  return createOffice(staff, { name: `Zz Brokerage ${run} ${n}`, officeId: `ZB${run}-${n}`, phone: "", city: "", state: "", mainOfficeKey });
};
const addAgent = async (in_: Office) => {
  const n = ++serial;
  return (
    await createMember(staff, {
      firstName: "Brokerage", lastName: `Agent${n}`, email: `brokerage-agent-${run}-${n}@osmls.example`, memberId: `ZG${run}-${n}`,
      role: "agent", officeKey: in_.OfficeKey, phone: "",
    })
  ).member;
};
const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "400000", ListingContractDate: "2026-01-15", ExpirationDate: "2999-12-31",
  StreetNumber: "12", StreetName: `Brokerage Test Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999",
  BedroomsTotal: "3", BathroomsTotalInteger: "2", ShowingInstructions: "Call the listing agent first.",
  ...changes,
});
const listing = (agent: Member) => createListing(agent, fields({ StreetNumber: String(++serial) }));
const pdf = new TextEncoder().encode("%PDF-1.4\n% brokerage test\n%%EOF\n");
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
/** The member as a page would load them: with the offices of their brokerage. */
const asLoaded = async (m: Member) => {
  const [row] = await db.select().from(member).where(eq(member.MemberKey, m.MemberKey));
  return { ...row, OsmlsBrokerageKey: await brokerageKeyOf(db, row.OfficeKey) };
};
const price = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0].ListPrice;

beforeAll(async () => {
  delete process.env.SMTP_URL;
  staff = (await db.select().from(member)).find((m) => m.MemberMlsId === "ST0001")!;
});
afterAll(async () => {
  process.env.SMTP_URL = smtp;
  await db.execute(sql`update "Member" set "MemberStatus" = 'Inactive' where "MemberMlsId" like ${`ZG${run}-%`}`);
  await pool.end();
});

describe("an agent who leaves for another brokerage", () => {
  it("can no longer change the old brokerage's listing, its photos or its documents", async () => {
    const [oldFirm, newFirm] = [await addOffice(), await addOffice()];
    const agent = await addAgent(oldFirm);
    const made = await listing(agent);
    await updateListing(agent, made.ListingKey, fields({ ListPrice: "410000" }));

    await moveMember(staff, agent.MemberKey, newFirm.OfficeKey, "Joined another brokerage");

    await expect(updateListing(agent, made.ListingKey, fields({ ListPrice: "1" }))).rejects.toThrow(LEFT_BROKERAGE);
    await expect(updateListing(agent, made.ListingKey, fields({ StandardStatus: "Withdrawn" }))).rejects.toThrow(LEFT_BROKERAGE);
    await expect(addPhoto(agent, made.ListingKey, jpeg)).rejects.toThrow(LEFT_BROKERAGE);
    await expect(addDocument(agent, made.ListingKey, { bytes: pdf, name: "Left.pdf", permission: "Agent Only" })).rejects.toThrow(LEFT_BROKERAGE);
    expect(await price(made.ListingKey)).toBe(410000);
    // The listing still names them and the office it was taken under.
    const [after] = await db.select().from(property).where(eq(property.ListingKey, made.ListingKey));
    expect(after).toMatchObject({ ListAgentKey: agent.MemberKey, ListOfficeKey: oldFirm.OfficeKey });
    expect(canEdit(await asLoaded(agent), after)).toBe(false);
  });

  it("can no longer read what only the listing agent may read", async () => {
    const [oldFirm, newFirm] = [await addOffice(), await addOffice()];
    const agent = await addAgent(oldFirm);
    const made = await listing(agent);
    const own = await addDocument(agent, made.ListingKey, { bytes: pdf, name: "Agreement.pdf", permission: "Agent Only" });
    const office = await addDocument(agent, made.ListingKey, { bytes: pdf, name: "Office.pdf", permission: "Office Only" });
    await db.update(property).set({ StandardStatus: "Closed", ClosePrice: 400000, CloseDate: "2026-02-01" }).where(eq(property.ListingKey, made.ListingKey));
    const before = await asLoaded(agent);
    expect((await getListing(made.ListingKey, before))!.documents).toHaveLength(2);
    expect((await getListing(made.ListingKey, before))!.showingVisible).toBe(true);

    await moveMember(staff, agent.MemberKey, newFirm.OfficeKey, "Joined another brokerage");

    const after = await asLoaded(agent);
    const seen = (await getListing(made.ListingKey, after))!;
    expect(seen.documents).toHaveLength(0);
    // Closed, so showing details are for the listing side and staff only.
    expect(seen.showingVisible).toBe(false);
    expect(await getDocumentForViewer(after, own.MediaKey)).toBeNull();
    expect(await getDocumentForViewer(after, office.MediaKey)).toBeNull();
    // Staff still can, and can still correct the listing.
    expect((await getListing(made.ListingKey, staff))!.documents).toHaveLength(2);
    await updateListing(staff, made.ListingKey, fields({ PublicRemarks: "Corrected by staff." }), "Agent has left the brokerage");
  });
});

describe("an agent who moves within one brokerage", () => {
  it("keeps their listing, from the main office to a branch and back", async () => {
    const main = await addOffice();
    const branch = await addOffice(main.OfficeKey);
    const agent = await addAgent(main);
    const made = await listing(agent);
    await addDocument(agent, made.ListingKey, { bytes: pdf, name: "Agreement.pdf", permission: "Agent Only" });

    await moveMember(staff, agent.MemberKey, branch.OfficeKey, "Moved to the branch");
    await updateListing(agent, made.ListingKey, fields({ ListPrice: "420000" }));
    const atBranch = await asLoaded(agent);
    expect(canEdit(atBranch, made)).toBe(true);
    expect((await getListing(made.ListingKey, atBranch))!.documents).toHaveLength(1);

    // A listing taken at the branch is still theirs back at the main office, and from a second branch.
    const atTheBranch = await listing((await asLoaded(agent)) as Member);
    const second = await addOffice(main.OfficeKey);
    await moveMember(staff, agent.MemberKey, second.OfficeKey, "Moved to another branch");
    await updateListing(agent, atTheBranch.ListingKey, fields({ ListPrice: "430000" }));
    await updateListing(agent, made.ListingKey, fields({ ListPrice: "425000" }));
    expect(await price(made.ListingKey)).toBe(425000);
  });

  it("loses a listing when their office is moved out of the brokerage that holds it", async () => {
    const main = await addOffice();
    const branch = await addOffice(main.OfficeKey);
    const elsewhere = await addOffice();
    const agent = await addAgent(branch);
    const atMain = await addAgent(main);
    const held = await listing(atMain);
    // An agent of the branch is moved to the main office's listing by staff naming them, to set the case up.
    await db.update(property).set({ ListAgentKey: agent.MemberKey }).where(eq(property.ListingKey, held.ListingKey));
    await updateListing(agent, held.ListingKey, fields({ ListPrice: "401000" }));

    await setMainOffice(staff, branch.OfficeKey, elsewhere.OfficeKey, "probe");

    await expect(updateListing(agent, held.ListingKey, fields({ ListPrice: "2" }))).rejects.toThrow(LEFT_BROKERAGE);
  });
});

describe("changing an office's brokerage", () => {
  const brokerageOf = async (o: Office) => (await db.select().from(officeTable).where(eq(officeTable.OfficeKey, o.OfficeKey)))[0].OsmlsBrokerageKey;

  it("needs a reason, and where the office has open listings, says how many and needs confirming", async () => {
    const [office, elsewhere] = [await addOffice(), await addOffice()];
    const agent = await addAgent(office);
    const [open] = [await listing(agent), await listing(agent)];
    // A listing that has ended does not count.
    await db.update(property).set({ StandardStatus: "Canceled" }).where(eq(property.ListingKey, open.ListingKey));
    expect((await getOfficeForAdmin(staff, office.OfficeKey))!.openListings).toBe(1);

    await expect(setMainOffice(staff, office.OfficeKey, elsewhere.OfficeKey, " ")).rejects.toThrow("Give a reason.");
    await expect(setMainOffice(staff, office.OfficeKey, elsewhere.OfficeKey, "Sold to another firm")).rejects.toThrow(
      /services 1 open listing\. Changing the office's brokerage does not move it: it stays held by the brokerage that holds it now.*Tick the box to confirm/,
    );
    expect((await getOfficeForAdmin(staff, office.OfficeKey))!.office.MainOfficeKey).toBeNull();

    await setMainOffice(staff, office.OfficeKey, elsewhere.OfficeKey, "Sold to another firm", true);
    const after = (await getOfficeForAdmin(staff, office.OfficeKey))!;
    expect(after.office.MainOfficeKey).toBe(elsewhere.OfficeKey);
    expect(after.history.map(({ entry }) => [entry.FieldName, entry.OsmlsCorrectionReason]).slice(0, 2).sort()).toEqual([
      ["MainOfficeKey", "Sold to another firm (1 open listing at the time, left with the brokerage that held it)"],
      ["OsmlsBrokerageKey", "Sold to another firm (1 open listing at the time, left with the brokerage that held it)"],
    ]);
  });

  it("needs no confirmation where the office has no open listings", async () => {
    const [office, elsewhere] = [await addOffice(), await addOffice()];
    await setMainOffice(staff, office.OfficeKey, elsewhere.OfficeKey, "Regrouped");
    expect((await getOfficeForAdmin(staff, office.OfficeKey))!.history[0].entry.OsmlsCorrectionReason).toBe("Regrouped");
    expect(await brokerageOf(office)).toBe(await brokerageOf(elsewhere));
  });
});

describe("a brokerage is a record, and a listing names the one that holds it", () => {
  const brokerageOf = async (o: Office) => (await db.select().from(officeTable).where(eq(officeTable.OfficeKey, o.OfficeKey)))[0].OsmlsBrokerageKey;
  const row = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0];

  it("gives an office standing alone a brokerage of its own, a branch its main office's, and a listing its office's", async () => {
    const main = await addOffice();
    const branch = await addOffice(main.OfficeKey);
    const alone = await addOffice();
    expect(await brokerageOf(branch)).toBe(await brokerageOf(main));
    expect(await brokerageOf(alone)).not.toBe(await brokerageOf(main));
    expect((await getOfficeForAdmin(staff, alone.OfficeKey))!.brokerage.BrokerageName).toBe(alone.OfficeName);
    expect((await getOfficeForAdmin(staff, branch.OfficeKey))!.brokerage.BrokerageName).toBe(main.OfficeName);
    const made = await listing(await addAgent(branch));
    expect(made.OsmlsBrokerageKey).toBe(await brokerageOf(main));
    expect(made.ListOfficeKey).toBe(branch.OfficeKey);
  });

  it("does not move a branch's listings when the branch goes to another brokerage", async () => {
    // Harborview's Lakeside branch, with its agent and listing, is sold to Summit.
    const harborview = await addOffice();
    const lakeside = await addOffice(harborview.OfficeKey);
    const summit = await addOffice();
    const agent = await addAgent(lakeside);
    const colleague = await addAgent(lakeside);
    const stays = await addAgent(harborview);
    const made = await listing(agent);
    await addDocument(agent, made.ListingKey, { bytes: pdf, name: "Agreement.pdf", permission: "Agent Only" });
    await addDocument(agent, made.ListingKey, { bytes: pdf, name: "Office.pdf", permission: "Office Only" });
    const { getMarketTime } = await import("../src/lib/market-time");
    const marketTimeBefore = (await getMarketTime([made.ListingKey])).get(made.ListingKey);
    const historyBefore = (await db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, made.ListingKey))).length;
    const before = await row(made.ListingKey);
    expect((await getListing(made.ListingKey, await asLoaded(agent)))!.documents).toHaveLength(2);
    expect((await getListing(made.ListingKey, await asLoaded(colleague)))!.documents).toHaveLength(1);
    expect((await getListing(made.ListingKey, await asLoaded(agent)))!.expirationDate).not.toBeNull();

    await setMainOffice(staff, lakeside.OfficeKey, summit.OfficeKey, "Lakeside sold to Summit", true);

    // The listing: still Harborview's, still serviced from Lakeside by the same agent, and not a word of its history changed.
    const after = await row(made.ListingKey);
    expect([after.OsmlsBrokerageKey, after.ListOfficeKey, after.ListAgentKey]).toEqual([await brokerageOf(harborview), lakeside.OfficeKey, agent.MemberKey]);
    expect(after.ModificationTimestamp.getTime()).toBe(before.ModificationTimestamp.getTime());
    expect((await db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, made.ListingKey))).length).toBe(historyBefore);
    expect((await getMarketTime([made.ListingKey])).get(made.ListingKey)).toEqual(marketTimeBefore);
    // The office is Summit's now.
    expect(await brokerageOf(lakeside)).toBe(await brokerageOf(summit));

    // Those who went with the office: no changing it, and nothing confidential about it.
    await expect(updateListing(agent, made.ListingKey, fields({ StreetNumber: made.StreetNumber, ListPrice: "1" }))).rejects.toThrow(LEFT_BROKERAGE);
    await expect(addPhoto(agent, made.ListingKey, jpeg)).rejects.toThrow(LEFT_BROKERAGE);
    for (const who of [agent, colleague]) {
      const seen = (await getListing(made.ListingKey, await asLoaded(who)))!;
      expect([seen.documents.length, seen.expirationDate]).toEqual([0, null]);
    }
    // Nobody at Summit gained anything over it.
    const atSummit = await addAgent(summit);
    await expect(updateListing(atSummit, made.ListingKey, fields({ StreetNumber: made.StreetNumber, ListPrice: "1" }))).rejects.toThrow("Only the listing agent, someone with a position over it at its brokerage, or MLS staff can change this listing.");
    expect((await getListing(made.ListingKey, await asLoaded(atSummit)))!.documents).toHaveLength(0);
    // Nor did an agent who stayed at Harborview, who was never on this listing; and MLS staff still can correct it.
    await expect(updateListing(stays, made.ListingKey, fields({ StreetNumber: made.StreetNumber, ListPrice: "1" }))).rejects.toThrow("Only the listing agent");
    await updateListing(staff, made.ListingKey, fields({ StreetNumber: made.StreetNumber, PublicRemarks: "Corrected by staff." }), "Left with Harborview when Lakeside was sold");
    // Staff are shown that the office services a listing another brokerage holds.
    expect((await getOfficeForAdmin(staff, lakeside.OfficeKey))!.heldElsewhere).toBe(1);
    expect((await getOfficeForAdmin(staff, harborview.OfficeKey))!.heldElsewhere).toBe(0);

    // A listing the agent takes at Lakeside from now on is Summit's.
    const next = await listing(agent);
    expect(next.OsmlsBrokerageKey).toBe(await brokerageOf(summit));
  });

  it("begins a new brokerage when a branch is made a main office, and leaves its listings where they were held", async () => {
    const main = await addOffice();
    const branch = await addOffice(main.OfficeKey);
    const agent = await addAgent(branch);
    const made = await listing(agent);
    const was = await brokerageOf(branch);
    await setMainOffice(staff, branch.OfficeKey, "", "Now a firm of its own", true);
    const now = await brokerageOf(branch);
    expect(now).not.toBe(was);
    expect((await getOfficeForAdmin(staff, branch.OfficeKey))!.brokerage.BrokerageName).toBe(branch.OfficeName);
    expect((await row(made.ListingKey)).OsmlsBrokerageKey).toBe(was);
    await expect(updateListing(agent, made.ListingKey, fields({ StreetNumber: made.StreetNumber, ListPrice: "1" }))).rejects.toThrow(LEFT_BROKERAGE);
    // Put back under the main office it left, it is of that brokerage again, and so is with the listing's.
    await setMainOffice(staff, branch.OfficeKey, main.OfficeKey, "Rejoined", true);
    expect(await brokerageOf(branch)).toBe(was);
    await updateListing(agent, made.ListingKey, fields({ StreetNumber: made.StreetNumber, ListPrice: "405000" }));
  });

  it("is not published under a brokerage its agent did not review: the office went to another while the review was open", async () => {
    const { randomUUID } = await import("node:crypto");
    const { publishDraft, reviewDraft, saveDraft, ReviewChanged } = await import("../src/lib/drafts");
    const harborview = await addOffice();
    const lakeside = await addOffice(harborview.OfficeKey);
    const summit = await addOffice();
    const agent = await addAgent(lakeside);
    const answers = { PropertyType: "Land", ListPrice: "300000", ListingContractDate: "2026-01-15", ExpirationDate: "2999-12-31", StreetNumber: String(++serial), StreetName: `Brokerage Test Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999" };
    const key = randomUUID();
    await saveDraft(agent, key, Object.fromEntries(Object.entries(answers).map(([name, now]) => [name, { was: [""], now }])), false);
    const reviewed = (await reviewDraft(agent, key))!;
    expect(reviewed.problems).toEqual([]);
    expect(reviewed.brokerage).toEqual({ BrokerageKey: await brokerageOf(harborview), BrokerageName: harborview.OfficeName });

    // The agent's office, the same office, is sold to Summit while the review is open.
    await setMainOffice(staff, lakeside.OfficeKey, summit.OfficeKey, "Lakeside sold to Summit");

    await expect(publishDraft(agent, key, reviewed.seal, "Active")).rejects.toThrow(ReviewChanged);
    expect(await db.select().from(property).where(eq(property.ListAgentKey, agent.MemberKey))).toEqual([]);
    // Looked at again, it says Summit, and is published as Summit's.
    const again = (await reviewDraft(agent, key))!;
    expect(again.brokerage.BrokerageName).toBe(summit.OfficeName);
    expect(again.office).toEqual(reviewed.office);
    expect(again.seal).not.toBe(reviewed.seal);
    const { listingKey } = await publishDraft(agent, key, again.seal, "Active");
    expect((await row(listingKey)).OsmlsBrokerageKey).toBe(await brokerageOf(summit));
  });

  it("counts a relisting's days on market by the brokerage each listing was held by, whatever is done to the offices since", async () => {
    const { getMarketTime } = await import("../src/lib/market-time");
    const { STARTING_MARKET_TIME_SETTINGS } = await import("../src/lib/rules/market-time");
    const on = (date: string) => new Date(`${date}T21:00:00Z`);
    const harborview = await addOffice();
    const lakeside = await addOffice(harborview.OfficeKey);
    const summit = await addOffice();
    const atMain = await addAgent(harborview);
    const atBranch = await addAgent(lakeside);
    const parcel = { ParcelNumber: `BR${run}-${++serial}`, CountyOrParish: "Test County", StreetNumber: "9" };
    const earlier = fields({ ...parcel, ListingContractDate: "2026-02-01" });
    // Listed by Harborview's main office for 60 days, canceled, and relisted ten days later by its Lakeside branch.
    const first = await createListing(atMain, earlier, { at: on("2026-03-01") });
    await updateListing(atMain, first.ListingKey, { ...earlier, StandardStatus: "Canceled" }, null, { at: on("2026-04-30") });
    const second = await createListing(atBranch, earlier, { at: on("2026-05-10") });
    const counted = async (resets: boolean) => {
      const figures = (await getMarketTime([second.ListingKey], { asOf: on("2026-05-20"), settings: { ...STARTING_MARKET_TIME_SETTINGS, brokerageChangeResets: resets } })).get(second.ListingKey)!;
      return { dom: figures.daysOnMarket, cdom: figures.cumulativeDaysOnMarket };
    };
    // One brokerage both times, so the count continues even where a different brokerage would start it again.
    expect(await counted(true)).toEqual({ dom: 10, cdom: 70 });

    // Lakeside is then sold to Summit. Both listings were Harborview's and still are: the figure does not move.
    await setMainOffice(staff, lakeside.OfficeKey, summit.OfficeKey, "Lakeside sold to Summit", true);
    expect(await counted(true)).toEqual({ dom: 10, cdom: 70 });
    expect(await counted(false)).toEqual({ dom: 10, cdom: 70 });

    // A third listing of the property, taken at Lakeside now that it is Summit's, is with a different brokerage.
    await updateListing(staff, second.ListingKey, { ...earlier, StandardStatus: "Canceled" }, "Canceled for the test", { at: on("2026-05-20") });
    const third = await createListing(atBranch, earlier, { at: on("2026-05-25") });
    const later = async (resets: boolean) => (await getMarketTime([third.ListingKey], { asOf: on("2026-05-30"), settings: { ...STARTING_MARKET_TIME_SETTINGS, brokerageChangeResets: resets } })).get(third.ListingKey)!.cumulativeDaysOnMarket;
    expect(await later(true)).toBe(5);
    expect(await later(false)).toBe(75);
  });

  it("allows nothing that depends on a brokerage to someone whose brokerage was not looked up", async () => {
    const { isListingAgent } = await import("../src/lib/access");
    const office = await addOffice();
    const agent = await addAgent(office);
    const made = await listing(agent);
    // As the rule alone sees them, with no brokerage looked up: not allowed.
    expect(isListingAgent(agent, made)).toBe(false);
    expect(isListingAgent(await asLoaded(agent), made)).toBe(true);
    // Every reading looks it up for itself, so the agent as a bare record still sees their own listing whole.
    expect((await getListing(made.ListingKey, agent))!.expirationDate).not.toBeNull();
  });
});
