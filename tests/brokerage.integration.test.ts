/*
 * An agent who leaves a brokerage loses its listings: changing them, and reading
 * what only the listing agent may read. Moving between two offices of one
 * brokerage loses nothing. Runs against the test database.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { member, property, type Member, type Office } from "../src/db/schema";
import { brokerageOfficeKeys } from "../src/lib/brokerage";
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
  return { ...row, OsmlsBrokerageOfficeKeys: await brokerageOfficeKeys(db, row.OfficeKey) };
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
  it("needs a reason, and where the office has open listings, says how many and needs confirming", async () => {
    const [office, elsewhere] = [await addOffice(), await addOffice()];
    const agent = await addAgent(office);
    const [open] = [await listing(agent), await listing(agent)];
    // A listing that has ended does not count.
    await db.update(property).set({ StandardStatus: "Canceled" }).where(eq(property.ListingKey, open.ListingKey));
    expect((await getOfficeForAdmin(staff, office.OfficeKey))!.openListings).toBe(1);

    await expect(setMainOffice(staff, office.OfficeKey, elsewhere.OfficeKey, " ")).rejects.toThrow("Give a reason.");
    await expect(setMainOffice(staff, office.OfficeKey, elsewhere.OfficeKey, "Entered under the wrong brokerage")).rejects.toThrow(
      /holds 1 open listing\. Changing its brokerage also changes which brokerage OSMLS treats as holding it\..*Tick the box to confirm/,
    );
    expect((await getOfficeForAdmin(staff, office.OfficeKey))!.office.MainOfficeKey).toBeNull();

    await setMainOffice(staff, office.OfficeKey, elsewhere.OfficeKey, "Entered under the wrong brokerage", true);
    const after = (await getOfficeForAdmin(staff, office.OfficeKey))!;
    expect(after.office.MainOfficeKey).toBe(elsewhere.OfficeKey);
    expect(after.history[0].entry).toMatchObject({
      ChangeType: "Brokerage Change",
      NewValue: elsewhere.OfficeKey,
      OsmlsCorrectionReason: "Entered under the wrong brokerage (1 open listing at the time)",
    });
    // The agent stays in the office, so the listing is still theirs to change.
    await updateListing(agent, (await db.select().from(property).where(eq(property.ListOfficeKey, office.OfficeKey))).find((l) => l.StandardStatus === "Active")!.ListingKey, fields({ ListPrice: "402000" }));
  });

  it("needs no confirmation where the office has no open listings", async () => {
    const [office, elsewhere] = [await addOffice(), await addOffice()];
    await setMainOffice(staff, office.OfficeKey, elsewhere.OfficeKey, "Regrouped");
    expect((await getOfficeForAdmin(staff, office.OfficeKey))!.history[0].entry.OsmlsCorrectionReason).toBe("Regrouped");
  });
});
