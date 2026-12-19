/*
 * A listing changing hands: reassigned within the brokerage that holds it, by
 * whoever answers for it there; transferred to another brokerage, by MLS staff
 * on recorded authorization. Written as the scenarios read (X1, X2, and the
 * proposal's examples 2 and 4), and each power tested both ways. Runs against
 * the test database.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { listingAgreement, member, property, type Member, type Office } from "../src/db/schema";
import { withBrokerage } from "../src/lib/brokerage";
import { MOVED_ON, TransferMovedOn, agentsToReassignTo, asReviewed, listingsNeedingAnAgent, reassignAllOf, reassignListing, reviewTransfer, transferListing, transferWithOffice } from "../src/lib/changing-hands";
import { addDocument, getDocumentForViewer } from "../src/lib/documents";
import { LEFT_BROKERAGE, createListing, getHistory, getListing, updateListing } from "../src/lib/listings";
import { getMarketTime } from "../src/lib/market-time";
import { createMember, moveMember, setMemberStatus } from "../src/lib/members";
import { createOffice, setMainOffice } from "../src/lib/offices";
import { givePosition } from "../src/lib/positions";

const run = Date.now();
let staff: Member;
let serial = 0;
const smtp = process.env.SMTP_URL;

const addOffice = async (mainOfficeKey = "") => {
  const n = ++serial;
  return createOffice(staff, { name: `Zz Hands ${run} ${n}`, officeId: `ZC${run}-${n}`, phone: "", city: "", state: "", mainOfficeKey });
};
const add = async (in_: Office, role: "agent" | "brokerage" = "agent") => {
  const n = ++serial;
  return (await createMember(staff, { firstName: "Hands", lastName: `Member${n}`, email: `hands-${run}-${n}@osmls.example`, memberId: `ZD${run}-${n}`, role, officeKey: in_.OfficeKey, phone: "" })).member;
};
const give = (who: Member, held: string, at: Office, whole = false) => givePosition(staff, { memberKey: who.MemberKey, position: held, officeKey: at.OfficeKey, whole }, "Appointed");
const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "400000", ListingContractDate: "2026-01-15",
  StreetNumber: "12", StreetName: `Hands Test Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999", BedroomsTotal: "3", BathroomsTotalInteger: "2",
  ...changes,
});
const listing = async (agent: Member) => {
  const StreetNumber = String(++serial);
  const made = await createListing(agent, fields({ StreetNumber, ExpirationDate: "2999-12-31" }));
  return { key: made.ListingKey, id: made.ListingId, edit: (changes: Record<string, unknown> = {}) => fields({ StreetNumber, ...changes }) };
};
const read = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0];
const whose = async (key: string) => {
  const l = await read(key);
  return [l.ListAgentKey, l.ListOfficeKey, l.OsmlsBrokerageKey];
};
const moves = async (key: string) =>
  (await getHistory(key))
    .map((h) => h.entry)
    .filter((h) => h.ChangeType === "Reassigned" || h.ChangeType === "Transferred")
    .map((h) => ({ field: h.FieldName, from: h.PreviousValue, to: h.NewValue, type: h.ChangeType, by: h.ChangedByMemberID, capacity: h.OsmlsCapacity, staff: h.OsmlsStaffCorrection, reason: h.OsmlsCorrectionReason, authorizedBy: h.OsmlsAuthorizedBy }));
/** The member as they are now, as a page would load them. */
const now = async (m: Member) => (await db.select().from(member).where(eq(member.MemberKey, m.MemberKey)))[0];
/** A transfer to an agent as staff would have reviewed it: at the brokerage the agent is with now, of the listing as it now stands. */
const to = async (m: Member, listingKey: string) => ({ agentKey: m.MemberKey, brokerageKey: (await withBrokerage(db, await now(m))).OsmlsBrokerageKey, asOf: asReviewed(await read(listingKey)) });
/** A listing as the office page names it when ticked: with the moment it was shown at. */
const shown = async (key: string) => `${key}@${asReviewed(await read(key))}`;
const named = (m: Member) => `${m.MemberFullName} (${m.MemberMlsId})`;
const pdf = new TextEncoder().encode("%PDF-1.4\n% hands test\n%%EOF\n");
const brokerageOf = async (o: Office) => (await withBrokerage(db, { MemberKey: staff.MemberKey, OfficeKey: o.OfficeKey }))!.OsmlsBrokerageKey!;
/** Two firms: Harborview with a main office and a branch, and Summit. */
const firms = async () => {
  const main = await addOffice();
  const branch = await addOffice(main.OfficeKey);
  const summit = await addOffice();
  const [alex, jordan, broker, branchManager, branchAgent, summitAgent, summitBroker] = [await add(main), await add(main), await add(main), await add(branch), await add(branch), await add(summit), await add(summit)];
  const support = await add(main, "brokerage");
  await give(broker, "Responsible Broker", main, true);
  await give(branchManager, "Manager", branch);
  await give(support, "Administrator", main, true);
  await give(summitBroker, "Responsible Broker", summit, true);
  return { main, branch, summit, alex, jordan, broker, branchManager, branchAgent, summitAgent, summitBroker, support };
};

beforeAll(async () => {
  delete process.env.SMTP_URL;
  staff = (await db.select().from(member)).find((m) => m.MemberMlsId === "ST0001")!;
});
afterAll(async () => {
  process.env.SMTP_URL = smtp;
  await db.execute(sql`update "Member" set "MemberStatus" = 'Inactive' where "MemberMlsId" like ${`ZD${run}-%`}`);
  await pool.end();
});

describe("an agent moves to another brokerage (X1)", () => {
  it("the old firm keeps the listing that stays and gives it to one of its own; the other goes with the agent, on recorded authorization", async () => {
    const f = await firms();
    const [stays, goes] = [await listing(f.alex), await listing(f.alex)];
    const officeOnly = await addDocument(f.alex, stays.key, { bytes: pdf, name: "Office only", permission: "Office Only" });
    const marketBefore = await getMarketTime([stays.key, goes.key]);
    const before = await read(stays.key);

    await moveMember(staff, f.alex.MemberKey, f.summit.OfficeKey, "Joined Summit");

    // Alex has lost both at once, and what was confidential in them.
    for (const l of [stays, goes]) await expect(updateListing(f.alex, l.key, l.edit({ ListPrice: "1" }))).rejects.toThrow(LEFT_BROKERAGE);
    expect(await getDocumentForViewer(await now(f.alex), officeOnly.MediaKey)).toBeNull();
    expect((await getListing(stays.key, await now(f.alex)))!.expirationDate).toBeNull();
    // Nothing moved by itself.
    expect(await whose(stays.key)).toEqual([f.alex.MemberKey, f.main.OfficeKey, await brokerageOf(f.main)]);

    // Harborview's responsible broker is shown both as having no agent able to act, and nobody else is.
    expect((await listingsNeedingAnAgent(f.broker))!.map((l) => [l.ListingId, l.why, l.agentName, l.ExpirationDate])).toEqual(
      [stays, goes].map((l) => [l.id, "left", f.alex.MemberFullName, "2999-12-31"]).sort(),
    );
    for (const who of [f.jordan, f.support, f.alex, null]) expect(await listingsNeedingAnAgent(who)).toBeNull();
    expect(await listingsNeedingAnAgent(f.summitBroker)).toEqual([]);

    // She gives the one that stays to Jordan, with a reason.
    await reassignListing(f.broker, stays.key, f.jordan.MemberKey, "Alex left; the seller stays with us");
    expect(await whose(stays.key)).toEqual([f.jordan.MemberKey, f.main.OfficeKey, await brokerageOf(f.main)]);
    expect(await moves(stays.key)).toEqual([
      { field: "ListAgentKey", from: named(f.alex), to: named(f.jordan), type: "Reassigned", by: f.broker.MemberMlsId, capacity: "Responsible Broker", staff: false, reason: "Alex left; the seller stays with us", authorizedBy: null },
    ]);
    // Nothing else about the listing changed.
    expect({ ...(await read(stays.key)), ListAgentKey: null, ModificationTimestamp: null }).toEqual({ ...before, ListAgentKey: null, ModificationTimestamp: null });
    await updateListing(f.jordan, stays.key, stays.edit({ ListPrice: "405000" }));
    expect((await getListing(stays.key, f.jordan))!.expirationDate).toBe("2999-12-31");

    // The other goes with Alex: MLS staff transfer it, saying why and on whose word.
    await transferListing(staff, goes.key, await to(f.alex, goes.key), "The seller is going with Alex", "Seller's signed release, and both brokers by email 12 Jan");
    expect(await whose(goes.key)).toEqual([f.alex.MemberKey, f.summit.OfficeKey, await brokerageOf(f.summit)]);
    const recorded = await moves(goes.key);
    expect(recorded.map((r) => [r.field, r.from, r.to]).sort()).toEqual([
      ["ListOfficeKey", `${f.main.OfficeName} (${f.main.OfficeMlsId})`, `${f.summit.OfficeName} (${f.summit.OfficeMlsId})`],
      ["OsmlsBrokerageKey", `${f.main.OfficeName} (brokerage ${await brokerageOf(f.main)})`, `${f.summit.OfficeName} (brokerage ${await brokerageOf(f.summit)})`],
    ]);
    for (const r of recorded) expect(r).toMatchObject({ type: "Transferred", by: staff.MemberMlsId, capacity: null, staff: true, reason: "The seller is going with Alex", authorizedBy: "Seller's signed release, and both brokers by email 12 Jan" });
    // Alex works it again, now as Summit's; Harborview has nothing over it.
    await updateListing(f.alex, goes.key, goes.edit({ ListPrice: "406000" }));
    await expect(updateListing(f.broker, goes.key, goes.edit({ ListPrice: "1" }))).rejects.toThrow("Only the listing agent, someone with a position over it");
    expect((await getListing(goes.key, await now(f.broker)))!.expirationDate).toBeNull();
    await updateListing(f.summitBroker, goes.key, goes.edit({ ListPrice: "407000" }));

    // Neither changed its days on market by changing hands.
    const marketAfter = await getMarketTime([stays.key, goes.key]);
    for (const l of [stays, goes]) expect(marketAfter.get(l.key)).toEqual(marketBefore.get(l.key));
    expect(await listingsNeedingAnAgent(f.broker)).toEqual([]);
  });
});

describe("an agent is suspended (X2)", () => {
  it("their broker, not MLS staff, carries on the listings, all at once, and history shows who acted", async () => {
    const f = await firms();
    const [one, two] = [await listing(f.alex), await listing(f.alex)];
    const closed = await listing(f.alex);
    await updateListing(staff, closed.key, closed.edit({ StandardStatus: "Canceled" }), "For the test");
    await setMemberStatus(staff, f.alex.MemberKey, "Inactive", "Licence lapsed");
    expect((await listingsNeedingAnAgent(f.broker))!.map((l) => [l.ListingId, l.why])).toEqual([one, two].map((l) => [l.id, "suspended"]).sort());

    // The broker works them directly meanwhile, and is recorded as doing so.
    await updateListing(f.broker, one.key, one.edit({ ListPrice: "401000" }));
    // Then gives them all to Jordan in one go.
    // A listing comes to Alex after she has looked. Only the two she was shown are given.
    const shown = (await listingsNeedingAnAgent(f.broker))!.map((l) => l.ListingKey);
    const late = await listing(f.jordan);
    // (However it came to be theirs: nothing gives a listing to a suspended agent, so the test writes it.)
    await db.update(property).set({ ListAgentKey: f.alex.MemberKey }).where(eq(property.ListingKey, late.key));
    expect(await reassignAllOf(f.broker, f.alex.MemberKey, shown, f.jordan.MemberKey, "Alex is suspended")).toBe(2);
    expect((await read(late.key)).ListAgentKey).toBe(f.alex.MemberKey);
    expect((await listingsNeedingAnAgent(f.broker))!.map((l) => l.ListingId)).toEqual([late.id]);
    await reassignListing(f.broker, late.key, f.jordan.MemberKey, "Alex is suspended");
    for (const l of [one, two]) {
      expect((await read(l.key)).ListAgentKey).toBe(f.jordan.MemberKey);
      expect(await moves(l.key)).toMatchObject([{ type: "Reassigned", by: f.broker.MemberMlsId, capacity: "Responsible Broker", reason: "Alex is suspended", from: named(f.alex), to: named(f.jordan) }]);
    }
    // A listing that has ended keeps the agent it had.
    expect((await read(closed.key)).ListAgentKey).toBe(f.alex.MemberKey);
    await expect(reassignListing(f.broker, closed.key, f.jordan.MemberKey, "Tidy")).rejects.toThrow("A listing that is Canceled keeps the agent it had.");
    await expect(reassignListing(staff, closed.key, f.jordan.MemberKey, "Tidy")).rejects.toThrow("A listing that is Canceled keeps the agent it had.");
    expect(await listingsNeedingAnAgent(f.broker)).toEqual([]);
  });
});

describe("reassigning", () => {
  it("is for a responsible broker or manager whose position reaches the listing, and MLS staff; for no one else", async () => {
    const f = await firms();
    const made = await listing(f.alex);
    const was = await whose(made.key);
    // Its own agent, a colleague, an administrator, the manager of another office, another brokerage's broker.
    for (const who of [f.alex, f.jordan, f.support, f.branchManager, f.summitBroker, null, { ...f.broker, MemberStatus: "Inactive" }]) {
      await expect(reassignListing(who, made.key, f.jordan.MemberKey, "No")).rejects.toThrow("Not found.");
      await expect(reassignAllOf(who, f.alex.MemberKey, [made.key], f.jordan.MemberKey, "No")).rejects.toThrow("Not found.");
      expect(await agentsToReassignTo(who, await read(made.key))).toBeNull();
    }
    expect(await whose(made.key)).toEqual(was);
    expect(await moves(made.key)).toEqual([]);

    await expect(reassignListing(f.broker, made.key, f.jordan.MemberKey, " ")).rejects.toThrow("Give a reason.");
    await expect(reassignListing(f.broker, made.key, "", "Why")).rejects.toThrow("Choose an agent.");
    await expect(reassignListing(f.broker, made.key, f.alex.MemberKey, "Why")).rejects.toThrow("is already this listing's agent.");
    await expect(reassignListing(f.broker, made.key, f.support.MemberKey, "Why")).rejects.toThrow("is not an agent, and cannot be a listing's agent.");
    // Not to another brokerage: that is a transfer, and not a broker's to make.
    await expect(reassignListing(f.broker, made.key, f.summitAgent.MemberKey, "Why")).rejects.toThrow("Moving it to another is a transfer, which MLS staff make.");
    await expect(transferListing(f.broker, made.key, await to(f.summitAgent, made.key), "Why", "Me")).rejects.toThrow("Not found.");
    await setMemberStatus(staff, f.jordan.MemberKey, "Inactive", "For the test");
    await expect(reassignListing(f.broker, made.key, f.jordan.MemberKey, "Why")).rejects.toThrow("is suspended.");
    await setMemberStatus(staff, f.jordan.MemberKey, "Active", "For the test");
    expect(await whose(made.key)).toEqual(was);

    // MLS staff do it as a correction, recorded as theirs.
    await reassignListing(staff, made.key, f.jordan.MemberKey, "At the broker's request");
    expect(await moves(made.key)).toMatchObject([{ type: "Reassigned", by: staff.MemberMlsId, staff: true, capacity: null, reason: "At the broker's request" }]);
  });

  it("follows the reach of the position: a manager of one office does not put a listing into another, and the brokerage's broker can", async () => {
    const f = await firms();
    const made = await listing(f.branchAgent);
    const second = await add(f.branch);
    expect((await agentsToReassignTo(f.branchManager, await read(made.key)))!.map((a) => a.MemberKey).sort()).toEqual([f.branchManager.MemberKey, second.MemberKey].sort());
    await expect(reassignListing(f.branchManager, made.key, f.jordan.MemberKey, "To the main office")).rejects.toThrow(`Your position does not reach ${f.main.OfficeName}`);
    await reassignListing(f.branchManager, made.key, second.MemberKey, "Within the branch");
    expect(await moves(made.key)).toMatchObject([{ capacity: "Manager", by: f.branchManager.MemberMlsId }]);
    // The broker for the whole brokerage moves it to the main office: the listing is then serviced from there, and the branch manager has nothing over it.
    expect((await agentsToReassignTo(f.broker, await read(made.key)))!.map((a) => a.MemberKey)).toContain(f.jordan.MemberKey);
    await reassignListing(f.broker, made.key, f.jordan.MemberKey, "To the main office");
    expect(await whose(made.key)).toEqual([f.jordan.MemberKey, f.main.OfficeKey, await brokerageOf(f.main)]);
    expect((await moves(made.key)).slice(0, 2).map((m) => m.field).sort()).toEqual(["ListAgentKey", "ListOfficeKey"]);
    await expect(reassignListing(f.branchManager, made.key, second.MemberKey, "Back")).rejects.toThrow("Not found.");
    // Authority is read when it is saved: a broker whose position has ended reassigns nothing.
    await setMemberStatus(staff, f.broker.MemberKey, "Inactive", "For the test");
    await expect(reassignListing(f.broker, made.key, f.alex.MemberKey, "After")).rejects.toThrow("Not found.");
  });
});

describe("transferring", () => {
  it("is for MLS staff alone, with a reason and who authorized it, to an active agent of another brokerage", async () => {
    const f = await firms();
    const made = await listing(f.alex);
    const was = await whose(made.key);
    for (const who of [f.alex, f.broker, f.summitBroker, f.summitAgent, null, { ...staff, MemberStatus: "Inactive" }])
      await expect(transferListing(who, made.key, await to(f.summitAgent, made.key), "Why", "Who")).rejects.toThrow("Not found.");
    await expect(transferListing(staff, made.key, await to(f.summitAgent, made.key), "", "Who")).rejects.toThrow("Give a reason.");
    await expect(transferListing(staff, made.key, await to(f.summitAgent, made.key), "Why", " ")).rejects.toMatchObject({ fieldErrors: { authorizedBy: "Say who authorized the transfer." } });
    await expect(transferListing(staff, made.key, await to(f.jordan, made.key), "Why", "Who")).rejects.toThrow("already holds this listing. Giving it to another of its agents is reassigning.");
    await expect(transferListing(staff, made.key, await to(f.support, made.key), "Why", "Who")).rejects.toThrow("is not an agent");
    expect(await whose(made.key)).toEqual(was);
    expect(await moves(made.key)).toEqual([]);

    await transferListing(staff, made.key, await to(f.summitAgent, made.key), "Sold with the client list", "Both brokers, in writing");
    expect(await whose(made.key)).toEqual([f.summitAgent.MemberKey, f.summit.OfficeKey, await brokerageOf(f.summit)]);
    expect((await moves(made.key)).map((m) => m.field).sort()).toEqual(["ListAgentKey", "ListOfficeKey", "OsmlsBrokerageKey"]);
    // The old side has nothing over it, and none of what was confidential; the new side has.
    for (const who of [f.alex, f.broker]) {
      await expect(updateListing(who, made.key, made.edit({ ListPrice: "1" }))).rejects.toThrow();
      expect((await getListing(made.key, await now(who)))!.expirationDate).toBeNull();
    }
    expect((await getListing(made.key, f.summitAgent))!.expirationDate).toBe("2999-12-31");
    // The agreement and its date went with the listing, untouched.
    expect((await db.select().from(listingAgreement).where(eq(listingAgreement.ListingKey, made.key)))[0].ExpirationDate).toBe("2999-12-31");
  });
});

describe("a branch changes brokerage (example 4)", () => {
  it("leaves its listings with the brokerage that held them, until staff transfer those that go and the old firm reassigns the rest", async () => {
    const f = await firms();
    const second = await add(f.branch);
    const [goes, alsoGoes, stays] = [await listing(f.branchAgent), await listing(second), await listing(f.branchAgent)];
    const market = await getMarketTime([goes.key, stays.key]);
    await setMainOffice(staff, f.branch.OfficeKey, f.summit.OfficeKey, "Sold to Summit", true);
    const [harborview, summit] = [await brokerageOf(f.main), await brokerageOf(f.summit)];
    for (const l of [goes, alsoGoes, stays]) expect((await read(l.key)).OsmlsBrokerageKey).toBe(harborview);
    // Harborview's broker is shown all three, serviced from an office that has left.
    expect((await listingsNeedingAnAgent(f.broker))!.map((l) => [l.ListingId, l.why]).sort()).toEqual([goes, alsoGoes, stays].map((l) => [l.id, "office left"]).sort());

    // Only staff, only this office's listings, only to agents now with the office's brokerage, and all or none.
    await expect(transferWithOffice(f.summitBroker, f.branch.OfficeKey, summit, [await shown(goes.key)], "Why", "Who")).rejects.toThrow("Not found.");
    await expect(transferWithOffice(staff, f.branch.OfficeKey, summit, [], "Why", "Who")).rejects.toThrow("Choose the listings to transfer.");
    await expect(transferWithOffice(staff, f.branch.OfficeKey, summit, [await shown(goes.key)], "Why", "")).rejects.toThrow("Say who authorized the transfer.");
    const elsewhere = await listing(f.jordan);
    await expect(transferWithOffice(staff, f.branch.OfficeKey, summit, [await shown(goes.key), await shown(elsewhere.key)], "Why", "Who")).rejects.toThrow(`Listing ${elsewhere.id} is not serviced from ${f.branch.OfficeName}.`);
    await setMemberStatus(staff, second.MemberKey, "Inactive", "For the test");
    await expect(transferWithOffice(staff, f.branch.OfficeKey, summit, [await shown(goes.key), await shown(alsoGoes.key)], "Why", "Who")).rejects.toThrow(`Listing ${alsoGoes.id}: ${second.MemberFullName} is suspended. Transfer it by itself, to an agent you choose.`);
    expect((await read(goes.key)).OsmlsBrokerageKey).toBe(harborview);
    await setMemberStatus(staff, second.MemberKey, "Active", "For the test");

    expect(await transferWithOffice(staff, f.branch.OfficeKey, summit, [await shown(goes.key), await shown(alsoGoes.key)], "Sellers agreed to go with the branch", "Sale agreement, schedule 2")).toBe(2);
    for (const [l, agent] of [[goes, f.branchAgent], [alsoGoes, second]] as const) {
      expect(await whose(l.key)).toEqual([agent.MemberKey, f.branch.OfficeKey, await brokerageOf(f.summit)]);
      expect(await moves(l.key)).toMatchObject([{ field: "OsmlsBrokerageKey", type: "Transferred", staff: true, authorizedBy: "Sale agreement, schedule 2" }]);
      expect((await getListing(l.key, await now(agent)))!.expirationDate).toBe("2999-12-31");
      await updateListing(agent, l.key, l.edit({ ListPrice: "402000" }));
    }
    // The one whose seller stayed is still Harborview's, and its broker gives it to one of her own.
    expect((await listingsNeedingAnAgent(f.broker))!.map((l) => l.ListingId)).toEqual([stays.id]);
    await reassignListing(f.broker, stays.key, f.jordan.MemberKey, "The seller stays with Harborview");
    expect(await whose(stays.key)).toEqual([f.jordan.MemberKey, f.main.OfficeKey, harborview]);
    expect(await listingsNeedingAnAgent(f.broker)).toEqual([]);
    const after = await getMarketTime([goes.key, stays.key]);
    for (const l of [goes, stays]) expect(after.get(l.key)).toEqual(market.get(l.key));
  });
});

describe("what was reviewed is what is done", () => {
  it("a broker gives only the listings shown, and none if any of them is no longer as it was shown", async () => {
    const f = await firms();
    const [one, two, three] = [await listing(f.alex), await listing(f.alex), await listing(f.alex)];
    await setMemberStatus(staff, f.alex.MemberKey, "Inactive", "Suspended");
    const shown = [one.key, two.key, three.key];
    const untouched = async () => expect((await Promise.all(shown.map(read))).map((l) => l.ListAgentKey)).toEqual(shown.map(() => f.alex.MemberKey));
    const giveAll = () => reassignAllOf(f.broker, f.alex.MemberKey, shown, f.jordan.MemberKey, "Alex is suspended");

    // None named, or one that is not a listing: nothing is given.
    await expect(reassignAllOf(f.broker, f.alex.MemberKey, [], f.jordan.MemberKey, "Why")).rejects.toThrow("Not found.");
    await expect(reassignAllOf(f.broker, f.alex.MemberKey, [...shown, "11111111-1111-4111-8111-111111111111"], f.jordan.MemberKey, "Why")).rejects.toThrow(MOVED_ON);
    // One of another agent's, slipped in among them.
    const others = await listing(f.jordan);
    await expect(reassignAllOf(f.broker, f.alex.MemberKey, [...shown, others.key], f.branchAgent.MemberKey, "Why")).rejects.toThrow(MOVED_ON);
    expect((await read(others.key)).ListAgentKey).toBe(f.jordan.MemberKey);
    await untouched();

    // Meanwhile one of the three was given to someone else: all three are refused, not two given.
    await reassignListing(staff, three.key, f.branchAgent.MemberKey, "At the seller's request");
    await expect(giveAll()).rejects.toThrow(MOVED_ON);
    await expect(reassignListing(staff, three.key, f.alex.MemberKey, "Back")).rejects.toThrow("is suspended.");
    await db.update(property).set({ ListAgentKey: f.alex.MemberKey }).where(eq(property.ListingKey, three.key));
    // Meanwhile one ended.
    await updateListing(staff, two.key, two.edit({ StandardStatus: "Canceled" }), "Seller canceled");
    await expect(giveAll()).rejects.toThrow(MOVED_ON);
    expect((await read(one.key)).ListAgentKey).toBe(f.alex.MemberKey);
    // Meanwhile the agent was reinstated: the listings no longer need anyone, and are left with their agent.
    const stillOpen = [one.key, three.key];
    await setMemberStatus(staff, f.alex.MemberKey, "Active", "Reinstated");
    await expect(reassignAllOf(f.broker, f.alex.MemberKey, stillOpen, f.jordan.MemberKey, "Alex is suspended")).rejects.toThrow(MOVED_ON);
    for (const key of stillOpen) expect((await read(key)).ListAgentKey).toBe(f.alex.MemberKey);
    expect(await moves(one.key)).toEqual([]);
    // As shown, it is done.
    await setMemberStatus(staff, f.alex.MemberKey, "Inactive", "Suspended again");
    expect(await reassignAllOf(f.broker, f.alex.MemberKey, stillOpen, f.jordan.MemberKey, "Alex is suspended")).toBe(2);
  });

  it("a transfer goes to the brokerage staff were shown, or nowhere", async () => {
    const f = await firms();
    const third = await addOffice();
    const made = await listing(f.alex);
    const was = await whose(made.key);
    // Staff look at a transfer to the Summit agent, and are shown Summit by name and by its own key.
    const review = (await reviewTransfer(staff, made.key, f.summitAgent.MemberMlsId))!;
    expect(review.to).toMatchObject({ agentKey: f.summitAgent.MemberKey, brokerageKey: await brokerageOf(f.summit), brokerage: `${f.summit.OfficeName} (brokerage ${await brokerageOf(f.summit)})` });
    expect(review.from.name).toBe(`${f.main.OfficeName} (brokerage ${await brokerageOf(f.main)})`);
    expect([review.documents, review.expirationDate]).toEqual([0, "2999-12-31"]);
    for (const who of [f.broker, f.alex, null]) expect(await reviewTransfer(who, made.key, f.summitAgent.MemberMlsId)).toBeNull();
    await expect(reviewTransfer(staff, made.key, "No such ID")).rejects.toThrow("There is no member with the ID No such ID.");
    await expect(reviewTransfer(staff, made.key, f.jordan.MemberMlsId)).rejects.toThrow("already holds this listing");

    // Before they send it, the agent moves to a third brokerage. What was authorized was Summit: nothing is transferred.
    await moveMember(staff, f.summitAgent.MemberKey, third.OfficeKey, "Changed firms");
    const sent = transferListing(staff, made.key, review.to, "Seller goes with the agent", "Seller, in writing");
    await expect(sent).rejects.toBeInstanceOf(TransferMovedOn);
    await expect(sent).rejects.toThrow(`is now with ${third.OfficeName} (brokerage ${await brokerageOf(third)}), not the brokerage you were shown. Nothing was transferred.`);
    // Nor with no brokerage said, or a made-up one.
    for (const brokerageKey of [undefined, "", await brokerageOf(f.main), "11111111-1111-4111-8111-111111111111"])
      await expect(transferListing(staff, made.key, { agentKey: f.summitAgent.MemberKey, brokerageKey, asOf: asReviewed(await read(made.key)) }, "Why", "Who")).rejects.toBeInstanceOf(TransferMovedOn);
    expect(await whose(made.key)).toEqual(was);
    expect(await moves(made.key)).toEqual([]);
    // The agent keeps what they could not see before.
    expect((await getListing(made.key, await now(f.summitAgent)))!.expirationDate).toBeNull();
  });

  it("listings follow an office to the brokerage staff were shown it in, or nowhere", async () => {
    const f = await firms();
    const third = await addOffice();
    const made = await listing(f.branchAgent);
    const document = await addDocument(f.branchAgent, made.key, { bytes: pdf, name: "Agreement", permission: "Agent Only" });
    await setMainOffice(staff, f.branch.OfficeKey, f.summit.OfficeKey, "Sold to Summit", true);
    const [harborview, summit] = [await brokerageOf(f.main), await brokerageOf(f.summit)];
    // Staff have the office's page open, offering a transfer to Summit, when someone else moves the office again.
    await setMainOffice(staff, f.branch.OfficeKey, third.OfficeKey, "Entered under the wrong firm", true);
    const sent = transferWithOffice(staff, f.branch.OfficeKey, summit, [await shown(made.key)], "Sellers go with the branch", "Sale agreement");
    await expect(sent).rejects.toBeInstanceOf(TransferMovedOn);
    await expect(sent).rejects.toThrow(`${f.branch.OfficeName} is no longer with the brokerage you were shown. Nothing was transferred.`);
    expect((await read(made.key)).OsmlsBrokerageKey).toBe(harborview);
    expect(await moves(made.key)).toEqual([]);
    // The third brokerage's people were given nothing of what is confidential.
    const thirdAgent = await add(third);
    expect(await getDocumentForViewer(thirdAgent, document.MediaKey)).toBeNull();
    expect(await getDocumentForViewer(await now(f.branchAgent), document.MediaKey)).toBeNull();
    // Reviewed again as it now stands, it is made.
    expect(await transferWithOffice(staff, f.branch.OfficeKey, await brokerageOf(third), [await shown(made.key)], "Sellers go with the branch", "Sale agreement, as amended")).toBe(1);
    expect((await read(made.key)).OsmlsBrokerageKey).toBe(await brokerageOf(third));
  });

  it("a transfer is of the listing as staff were shown it: changed since by anyone, it is looked at again", async () => {
    const f = await firms();
    const lakeside = await addOffice();
    const lakesideAgent = await add(lakeside);
    const made = await listing(f.alex);
    const send = (review: { to: { agentKey: string; brokerageKey: string; asOf: string } }) => transferListing(staff, made.key, review.to, "Seller goes to Summit", "Harborview's broker and the seller");
    const refusal = `Listing ${made.id} has been changed since you looked at this transfer. Nothing was transferred.`;

    // Staff review a transfer from Harborview to Summit. Meanwhile it is transferred from Harborview to Lakeside.
    const first = (await reviewTransfer(staff, made.key, f.summitAgent.MemberMlsId))!;
    await transferListing(staff, made.key, await to(lakesideAgent, made.key), "Seller goes to Lakeside", "Both brokers");
    // The first authorization was Harborview's to give. It does not take the listing from Lakeside.
    await expect(send(first)).rejects.toBeInstanceOf(TransferMovedOn);
    await expect(send(first)).rejects.toThrow(refusal);
    expect(await whose(made.key)).toEqual([lakesideAgent.MemberKey, lakeside.OfficeKey, await brokerageOf(lakeside)]);
    expect((await moves(made.key)).filter((m) => m.field === "OsmlsBrokerageKey")).toHaveLength(1);

    // A document added while the review is open: staff were shown one fewer than would now go.
    const second = (await reviewTransfer(staff, made.key, f.summitAgent.MemberMlsId))!;
    expect(second.from.name).toContain(lakeside.OfficeName);
    expect(second.documents).toBe(0);
    await addDocument(lakesideAgent, made.key, { bytes: pdf, name: "Listing agreement", permission: "Agent Only" });
    await expect(send(second)).rejects.toThrow(refusal);
    // So with any other change to the listing, and with no moment given at all.
    const third = (await reviewTransfer(staff, made.key, f.summitAgent.MemberMlsId))!;
    expect(third.documents).toBe(1);
    await updateListing(lakesideAgent, made.key, made.edit({ ListPrice: "390000" }));
    await expect(send(third)).rejects.toThrow(refusal);
    await expect(send({ to: { ...third.to, asOf: "" } })).rejects.toThrow(refusal);
    expect((await read(made.key)).OsmlsBrokerageKey).toBe(await brokerageOf(lakeside));
    // Looked at as it stands, it is made.
    await send((await reviewTransfer(staff, made.key, f.summitAgent.MemberMlsId))!);
    expect((await read(made.key)).OsmlsBrokerageKey).toBe(await brokerageOf(f.summit));
  });

  it("listings following an office are held to how each stood when it was ticked", async () => {
    const f = await firms();
    const lakeside = await addOffice();
    const lakesideAgent = await add(lakeside);
    const [changed, same] = [await listing(f.branchAgent), await listing(f.branchAgent)];
    await setMainOffice(staff, f.branch.OfficeKey, f.summit.OfficeKey, "Sold to Summit", true);
    const summit = await brokerageOf(f.summit);
    const ticked = [await shown(changed.key), await shown(same.key)];
    // One of the two goes to Lakeside before the form is sent.
    await transferListing(staff, changed.key, await to(lakesideAgent, changed.key), "Seller chose Lakeside", "Both brokers");
    await expect(transferWithOffice(staff, f.branch.OfficeKey, summit, ticked, "Sellers go with the branch", "Sale agreement")).rejects.toThrow(`Listing ${changed.id} has been changed since you looked. Nothing was transferred.`);
    expect((await read(same.key)).OsmlsBrokerageKey).toBe(await brokerageOf(f.main));
    expect((await read(changed.key)).OsmlsBrokerageKey).toBe(await brokerageOf(lakeside));
    await expect(transferWithOffice(staff, f.branch.OfficeKey, summit, [same.key], "Why", "Who")).rejects.toBeInstanceOf(TransferMovedOn);
    expect(await transferWithOffice(staff, f.branch.OfficeKey, summit, [await shown(same.key)], "Sellers go with the branch", "Sale agreement")).toBe(1);
  });

  it("history names each brokerage by its own key as well as its name, so two of one name are told apart", async () => {
    const f = await firms();
    const twin = await createOffice(staff, { name: f.main.OfficeName, officeId: `ZC${run}-twin`, phone: "", city: "", state: "", mainOfficeKey: "" });
    const twinAgent = await add(twin);
    const made = await listing(f.alex);
    await transferListing(staff, made.key, await to(twinAgent, made.key), "Moved to the other firm of that name", "Both brokers");
    const entry = (await moves(made.key)).find((m) => m.field === "OsmlsBrokerageKey")!;
    expect(entry.from).toBe(`${f.main.OfficeName} (brokerage ${await brokerageOf(f.main)})`);
    expect(entry.to).toBe(`${f.main.OfficeName} (brokerage ${await brokerageOf(twin)})`);
    expect(entry.from).not.toBe(entry.to);
  });
});
