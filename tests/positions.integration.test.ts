/*
 * Positions in a brokerage: who may be put into one and by whom, replacing a
 * responsible broker with nothing else touched, who answers for an office, and
 * what ends a position. And brokerage staff, the kind of member who is neither
 * an agent nor MLS staff. Runs against the test database.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { historyTransactional, member, position, property, type Member, type Office } from "../src/db/schema";
import { createListing, getListing, updateListing } from "../src/lib/listings";
import { createMember, getMemberHistory, moveMember, setCapabilities, setMemberStatus, updateMember } from "../src/lib/members";
import { createOffice, getOfficeForAdmin, setMainOffice, setOfficeStatus } from "../src/lib/offices";
import { candidatesFor, endPosition, givePosition, positionsBearingOn, responsibleBrokerFor } from "../src/lib/positions";

const run = Date.now();
let staff: Member;
let serial = 0;
const smtp = process.env.SMTP_URL;

const addOffice = async (mainOfficeKey = "") => {
  const n = ++serial;
  return createOffice(staff, { name: `Zz Position ${run} ${n}`, officeId: `ZP${run}-${n}`, phone: "", city: "", state: "", mainOfficeKey });
};
const add = async (in_: Office, role: "agent" | "brokerage" = "agent") => {
  const n = ++serial;
  return (
    await createMember(staff, {
      firstName: "Position", lastName: `Member${n}`, email: `position-${run}-${n}@osmls.example`, memberId: `ZQ${run}-${n}`, role, officeKey: in_.OfficeKey, phone: "",
    })
  ).member;
};
const give = (who: Member, held: string, at: Office, whole = false, reason = "Appointed") => givePosition(staff, { memberKey: who.MemberKey, position: held, officeKey: at.OfficeKey, whole }, reason);
const held = async (at: Office) => (await positionsBearingOn(db, at.OfficeKey)).map((p) => [p.Position, p.memberId, p.OfficeKey ? "office" : "brokerage", p.inEffect]);
const keyOf = async (who: Member, at: Office) => (await positionsBearingOn(db, at.OfficeKey)).find((p) => p.MemberKey === who.MemberKey)!.PositionKey;
const answers = async (at: Office) => (await responsibleBrokerFor(db, at.OfficeKey))?.memberId ?? null;
const recordOf = async (who: Member) =>
  (await getMemberHistory(staff, who.MemberKey))!
    .filter((h) => h.entry.FieldName === "OsmlsPosition")
    .map((h) => [h.entry.ChangeType, h.entry.PreviousValue ?? h.entry.NewValue, h.entry.OsmlsCorrectionReason])
    .reverse();
const details = (m: Member, role: string, officeKey = "") => ({ firstName: m.MemberFirstName, lastName: m.MemberLastName, memberId: m.MemberMlsId, phone: "", role, officeKey });
const listing = (agent: Member) =>
  createListing(agent, {
    StandardStatus: "Active", PropertyType: "Residential", ListPrice: "400000", ListingContractDate: "2026-01-15", ExpirationDate: "2999-12-31",
    StreetNumber: String(++serial), StreetName: `Position Test Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999", BedroomsTotal: "3", BathroomsTotalInteger: "2",
  });

beforeAll(async () => {
  delete process.env.SMTP_URL;
  staff = (await db.select().from(member)).find((m) => m.MemberMlsId === "ST0001")!;
});
afterAll(async () => {
  process.env.SMTP_URL = smtp;
  await db.execute(sql`update "Member" set "MemberStatus" = 'Inactive' where "MemberMlsId" like ${`ZQ${run}-%`}`);
  await pool.end();
});

describe("brokerage staff", () => {
  it("belong to an office, are not agents, and can do nothing with listings", async () => {
    const office = await addOffice();
    const agent = await add(office);
    const support = await add(office, "brokerage");
    expect(support).toMatchObject({ OsmlsRole: "brokerage", OfficeKey: office.OfficeKey, OsmlsCapabilities: [] });
    await expect(createMember(staff, { firstName: "No", lastName: "Office", email: `none-${run}@osmls.example`, memberId: `ZQ${run}-none`, role: "brokerage", officeKey: "", phone: "" })).rejects.toMatchObject({
      fieldErrors: { officeKey: "Choose their office. An agent, and brokerage staff, belong to one." },
    });
    // They cannot enter a listing, change one, or see what agents see of one, even in their own office.
    await expect(listing(support)).rejects.toThrow("Only agents can enter listings.");
    const made = await listing(agent);
    await expect(updateListing(support, made.ListingKey, { ...made, ListPrice: "1" } as never)).rejects.toThrow("Only the listing agent or MLS staff can change this listing.");
    const seen = (await getListing(made.ListingKey, support))!;
    expect([seen.showingVisible, seen.expirationDate, seen.documents.length]).toEqual([false, null, 0]);
    // They count as people in the office: it cannot be deactivated around them, and they can be moved.
    await setMemberStatus(staff, agent.MemberKey, "Inactive", "For the test");
    await expect(setOfficeStatus(staff, office.OfficeKey, "Inactive", "Closing")).rejects.toThrow(`This office has 1 active member (${support.MemberFullName}). Move or suspend them first.`);
    const other = await addOffice();
    await moveMember(staff, support.MemberKey, other.OfficeKey, "Moved");
    await setOfficeStatus(staff, office.OfficeKey, "Inactive", "Closing");
  });

  it("can be made an agent, and an agent brokerage staff, by whoever manages members, keeping their office", async () => {
    const office = await addOffice();
    const person = await add(office, "brokerage");
    // A staff account that manages members and nothing else, as the database has it: what a caller claims to hold is not gone by.
    const n = ++serial;
    const { member: limited } = await createMember(staff, { firstName: "Limited", lastName: `Staff${n}`, email: `position-${run}-${n}@osmls.example`, memberId: `ZQ${run}-${n}`, role: "staff", officeKey: "", phone: "" });
    await setCapabilities(staff, limited.MemberKey, ["members"], "For the test");
    const [managesMembers] = await db.select().from(member).where(eq(member.MemberKey, limited.MemberKey));
    await updateMember(managesMembers, person.MemberKey, details(person, "agent"));
    const [now] = await db.select().from(member).where(eq(member.MemberKey, person.MemberKey));
    expect([now.OsmlsRole, now.OfficeKey]).toEqual(["agent", office.OfficeKey]);
    await updateMember(managesMembers, person.MemberKey, details(person, "brokerage"));
    // Their office is not changed along the way: that is a move, which ends what they hold in the brokerage they leave.
    const elsewhere = await addOffice();
    await give(person, "Administrator", office);
    const refusal = "Their office stays the same when their role changes. To change their office, move them, below.";
    await expect(updateMember(staff, person.MemberKey, details(person, "agent", elsewhere.OfficeKey))).rejects.toMatchObject({ fieldErrors: { officeKey: refusal } });
    expect((await db.select().from(member).where(eq(member.MemberKey, person.MemberKey)))[0]).toMatchObject({ OsmlsRole: "brokerage", OfficeKey: office.OfficeKey });
    expect(await held(office)).toEqual([["Administrator", person.MemberMlsId, "office", true]]);
    // Naming the office they are already in changes nothing about it, and the position is kept.
    await updateMember(staff, person.MemberKey, details(person, "agent", office.OfficeKey));
    expect(await held(office)).toEqual([["Administrator", person.MemberMlsId, "office", true]]);
    await updateMember(staff, person.MemberKey, details(person, "brokerage"));
    // Moved, the position at the brokerage they left has ended.
    await moveMember(staff, person.MemberKey, elsewhere.OfficeKey, "Joined another firm");
    expect([await held(office), await held(elsewhere)]).toEqual([[], []]);
    // To MLS staff is managing staff, as it always was.
    await expect(updateMember(managesMembers, person.MemberKey, details(person, "staff"))).rejects.toThrow("Not found.");
  });
});

describe("giving a position", () => {
  it("is for MLS staff who manage offices, with a reason, to an active member of that brokerage of the right kind", async () => {
    const main = await addOffice();
    const branch = await addOffice(main.OfficeKey);
    const elsewhere = await addOffice();
    const [agent, support, outsider] = [await add(branch), await add(branch, "brokerage"), await add(elsewhere)];
    const input = { memberKey: agent.MemberKey, position: "Manager", officeKey: branch.OfficeKey };

    for (const who of [agent, null, { ...staff, OsmlsCapabilities: ["members", "settings"] }, { ...staff, MemberStatus: "Inactive" }]) {
      await expect(givePosition(who as Member | null, input, "No")).rejects.toThrow("Not found.");
    }
    await expect(givePosition(staff, input, " ")).rejects.toThrow("Give a reason.");
    await expect(givePosition(staff, { ...input, position: "Owner" }, "Why")).rejects.toThrow("Choose a position.");
    await expect(givePosition(staff, { ...input, memberKey: "" }, "Why")).rejects.toThrow("Choose a member from the list.");
    await expect(give(outsider, "Manager", branch)).rejects.toThrow(`${outsider.MemberFullName} is not with ${main.OfficeName}.`);
    await expect(give(staff, "Administrator", branch)).rejects.toThrow("is MLS staff, and cannot hold a position in a brokerage.");
    await expect(give(support, "Responsible Broker", branch)).rejects.toThrow(`Only an agent can be responsible broker. ${support.MemberFullName} is not one.`);
    await expect(give(support, "Manager", branch)).rejects.toThrow("Only an agent can be a manager.");
    await setMemberStatus(staff, outsider.MemberKey, "Inactive", "For the test");
    await expect(give(outsider, "Manager", elsewhere)).rejects.toThrow("is suspended. Reinstate them first.");
    expect(await held(branch)).toEqual([]);

    await give(agent, "Manager", branch);
    await give(support, "Administrator", branch);
    // Given again, it is held once.
    await give(agent, "Manager", branch);
    expect(await held(branch)).toEqual([["Manager", agent.MemberMlsId, "office", true], ["Administrator", support.MemberMlsId, "office", true]]);
    expect(await recordOf(agent)).toEqual([["Position Given", `Manager, ${branch.OfficeName}`, "Appointed"]]);
    // One person may hold more than one, here and for the whole brokerage, and stays an agent throughout.
    await give(agent, "Administrator", main, true);
    expect((await held(branch)).filter((p) => p[1] === agent.MemberMlsId).map((p) => [p[0], p[2]])).toEqual([["Manager", "office"], ["Administrator", "brokerage"]]);
    expect((await db.select().from(member).where(eq(member.MemberKey, agent.MemberKey)))[0].OsmlsRole).toBe("agent");
    // Those who may be chosen from an office's page are the active people of its brokerage.
    expect((await candidatesFor(db, main.OfficeKey)).map((c) => c.MemberMlsId).sort()).toEqual([agent.MemberMlsId, support.MemberMlsId].sort());
  });

  it("gives nobody any power over listings yet", async () => {
    const office = await addOffice();
    const [agent, broker] = [await add(office), await add(office)];
    const made = await listing(agent);
    await give(broker, "Responsible Broker", office);
    await expect(updateListing(broker, made.ListingKey, { ...made, ListPrice: "1" } as never)).rejects.toThrow("Only the listing agent or MLS staff can change this listing.");
    expect((await getListing(made.ListingKey, broker))!.expirationDate).toBeNull();
  });
});

describe("the responsible broker", () => {
  it("is replaced with no listing, member or permission touched but the position", async () => {
    const main = await addOffice();
    const branch = await addOffice(main.OfficeKey);
    const [pat, morgan, agent] = [await add(main), await add(main), await add(branch)];
    const made = await listing(agent);
    await give(pat, "Responsible Broker", main, true, "First appointed");
    expect(await answers(main)).toBe(pat.MemberMlsId);
    const snapshot = async () => ({
      listing: (await db.select().from(property).where(eq(property.ListingKey, made.ListingKey)))[0],
      people: (await db.select().from(member).where(eq(member.OfficeKey, main.OfficeKey))).map((m) => [m.MemberKey, m.OsmlsRole, m.OfficeKey, m.MemberStatus, m.ModificationTimestamp.getTime()]).sort(),
      listingHistory: (await db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, made.ListingKey))).length,
    });
    const before = await snapshot();

    await give(morgan, "Responsible Broker", main, true, "Pat retired");

    expect(await snapshot()).toEqual(before);
    expect(await answers(main)).toBe(morgan.MemberMlsId);
    expect(await answers(branch)).toBe(morgan.MemberMlsId);
    // One at a time: Pat's ended in the same act, and each record says what happened.
    expect((await held(main)).filter((p) => p[0] === "Responsible Broker")).toEqual([["Responsible Broker", morgan.MemberMlsId, "brokerage", true]]);
    expect(await recordOf(pat)).toEqual([
      ["Position Given", `Responsible Broker, the whole of ${main.OfficeName}`, "First appointed"],
      ["Position Ended", `Responsible Broker, the whole of ${main.OfficeName}`, `Replaced by ${morgan.MemberFullName}. Pat retired`],
    ]);
    expect(await recordOf(morgan)).toEqual([["Position Given", `Responsible Broker, the whole of ${main.OfficeName}`, "Pat retired"]]);
    // Pat is still Pat: the same account, an agent, with the position's dates kept.
    const pats = await db.select().from(position).where(eq(position.MemberKey, pat.MemberKey));
    expect(pats).toHaveLength(1);
    expect(pats[0].EndTimestamp).not.toBeNull();
    expect((await db.select().from(member).where(eq(member.MemberKey, pat.MemberKey)))[0]).toMatchObject({ OsmlsRole: "agent", MemberStatus: "Active" });
  });

  it("answers for an office as its own, or failing that as the brokerage's", async () => {
    const main = await addOffice();
    const [east, west] = [await addOffice(main.OfficeKey), await addOffice(main.OfficeKey)];
    const [whole, ofEast] = [await add(main), await add(east)];
    expect([await answers(main), await answers(east)]).toEqual([null, null]);
    await give(whole, "Responsible Broker", main, true);
    expect([await answers(main), await answers(east), await answers(west)]).toEqual([whole.MemberMlsId, whole.MemberMlsId, whole.MemberMlsId]);
    await give(ofEast, "Responsible Broker", east);
    expect([await answers(main), await answers(east), await answers(west)]).toEqual([whole.MemberMlsId, ofEast.MemberMlsId, whole.MemberMlsId]);
    // East's own is suspended: the position is theirs still, counts for nothing, and the brokerage's answers meanwhile.
    await setMemberStatus(staff, ofEast.MemberKey, "Inactive", "For the test");
    expect(await answers(east)).toBe(whole.MemberMlsId);
    expect((await held(east)).find((p) => p[1] === ofEast.MemberMlsId)).toEqual(["Responsible Broker", ofEast.MemberMlsId, "office", false]);
    await setMemberStatus(staff, ofEast.MemberKey, "Active", "For the test");
    expect(await answers(east)).toBe(ofEast.MemberMlsId);
    expect((await getOfficeForAdmin(staff, east.OfficeKey))!.positions.map((p) => p.memberId)).toEqual([ofEast.MemberMlsId, whole.MemberMlsId]);
  });

  it("for a whole brokerage that has agents is replaced, not removed", async () => {
    const main = await addOffice();
    const [broker, agent, next] = [await add(main), await add(main), await add(main)];
    await give(broker, "Responsible Broker", main, true);
    const stop = `${broker.MemberFullName} is the responsible broker for the whole of ${main.OfficeName}, which has agents.`;
    await expect(endPosition(staff, await keyOf(broker, main), "Leaving")).rejects.toThrow(`${stop} Put their replacement into the position instead: that ends this one.`);
    // Nor by taking them out of the brokerage, or making them something that cannot hold it.
    const elsewhere = await addOffice();
    await expect(moveMember(staff, broker.MemberKey, elsewhere.OfficeKey, "Joined another firm")).rejects.toThrow(`${stop} Put someone else into that position first.`);
    await expect(updateMember(staff, broker.MemberKey, details(broker, "brokerage"))).rejects.toThrow("Put someone else into that position first.");
    expect((await db.select().from(member).where(eq(member.MemberKey, broker.MemberKey)))[0]).toMatchObject({ OfficeKey: main.OfficeKey, OsmlsRole: "agent" });
    expect(await answers(main)).toBe(broker.MemberMlsId);
    // Suspending is never held up: the position stays theirs and is not in effect.
    await setMemberStatus(staff, broker.MemberKey, "Inactive", "Disciplinary");
    expect(await answers(main)).toBeNull();
    await setMemberStatus(staff, broker.MemberKey, "Active", "Reinstated");
    // Replaced, they are free to go.
    await give(next, "Responsible Broker", main, true);
    await moveMember(staff, broker.MemberKey, elsewhere.OfficeKey, "Joined another firm");
    // An office's own responsible broker can simply be ended: the brokerage's answers for it then.
    await give(agent, "Responsible Broker", main);
    await endPosition(staff, await keyOf(agent, main), "No longer needed");
    expect(await answers(main)).toBe(next.MemberMlsId);
    // And the last agent of a brokerage can be its responsible broker and leave: nobody is left to answer for.
    const solo = await addOffice();
    const only = await add(solo);
    await give(only, "Responsible Broker", solo, true);
    await moveMember(staff, only.MemberKey, elsewhere.OfficeKey, "Closed the firm");
    expect(await held(solo)).toEqual([]);
  });
});

describe("what ends a position", () => {
  it("ending it, with a reason, by staff who manage offices", async () => {
    const office = await addOffice();
    const manager = await add(office);
    await give(manager, "Manager", office);
    const key = await keyOf(manager, office);
    await expect(endPosition(manager, key, "No")).rejects.toThrow("Not found.");
    await expect(endPosition(staff, key, "")).rejects.toThrow("Give a reason.");
    await endPosition(staff, key, "Stepped down");
    await endPosition(staff, key, "Again");
    expect(await held(office)).toEqual([]);
    expect(await recordOf(manager)).toEqual([["Position Given", `Manager, ${office.OfficeName}`, "Appointed"], ["Position Ended", `Manager, ${office.OfficeName}`, "Stepped down"]]);
    // The row is kept, with its dates.
    expect(await db.select().from(position).where(and(eq(position.MemberKey, manager.MemberKey), isNull(position.EndTimestamp)))).toEqual([]);
    expect(await db.select().from(position).where(eq(position.MemberKey, manager.MemberKey))).toHaveLength(1);
  });

  it("leaving the brokerage, but not moving between its offices", async () => {
    const main = await addOffice();
    const branch = await addOffice(main.OfficeKey);
    const elsewhere = await addOffice();
    const person = await add(main);
    await give(person, "Manager", main);
    await give(person, "Administrator", branch);
    await moveMember(staff, person.MemberKey, branch.OfficeKey, "To the branch");
    expect((await held(main)).map((p) => p[0])).toEqual(["Manager"]);
    expect((await held(branch)).map((p) => p[0])).toEqual(["Administrator"]);
    await moveMember(staff, person.MemberKey, elsewhere.OfficeKey, "Joined another firm");
    expect([await held(main), await held(branch)]).toEqual([[], []]);
    expect((await recordOf(person)).filter((r) => r[0] === "Position Ended").map((r) => r[2])).toEqual(["Left the brokerage. Joined another firm", "Left the brokerage. Joined another firm"]);
  });

  it("becoming a kind of member that may not hold it", async () => {
    const office = await addOffice();
    const person = await add(office);
    await give(person, "Manager", office);
    await give(person, "Administrator", office);
    await updateMember(staff, person.MemberKey, details(person, "brokerage"));
    // Brokerage staff may be an administrator, and not a manager.
    expect(await held(office)).toEqual([["Administrator", person.MemberMlsId, "office", true]]);
    await updateMember(staff, person.MemberKey, details(person, "staff"));
    expect(await held(office)).toEqual([]);
  });

  it("its office going to another brokerage", async () => {
    const main = await addOffice();
    const branch = await addOffice(main.OfficeKey);
    const summit = await addOffice();
    const [stays, goes] = [await add(main), await add(branch)];
    await give(stays, "Responsible Broker", main, true);
    await give(stays, "Manager", branch);
    await give(goes, "Responsible Broker", branch);
    await give(goes, "Administrator", main, true);

    await setMainOffice(staff, branch.OfficeKey, summit.OfficeKey, "Sold to Summit");

    // Everything held for the branch, and everything its people held in the brokerage they left, has ended.
    expect(await held(main)).toEqual([["Responsible Broker", stays.MemberMlsId, "brokerage", true]]);
    expect(await held(branch)).toEqual([]);
    expect(await answers(branch)).toBeNull();
    expect((await recordOf(goes)).filter((r) => r[0] === "Position Ended").map((r) => r[2])).toEqual([
      `${branch.OfficeName} left the brokerage. Sold to Summit`, `${branch.OfficeName} left the brokerage. Sold to Summit`,
    ]);
    // An office whose own person answers for the whole brokerage cannot be taken out from under the agents left behind.
    const firm = await addOffice();
    const wing = await addOffice(firm.OfficeKey);
    const [head, left] = [await add(wing), await add(firm)];
    await give(head, "Responsible Broker", firm, true);
    await expect(setMainOffice(staff, wing.OfficeKey, summit.OfficeKey, "Sold")).rejects.toThrow(`${head.MemberFullName} is the responsible broker for the whole of ${firm.OfficeName}, which has agents. Put someone else into that position first.`);
    expect(left.OfficeKey).toBe(firm.OfficeKey);
  });
});
