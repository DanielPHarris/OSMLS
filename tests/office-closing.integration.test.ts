/*
 * Closing an office in one sitting (scenario X8, the proposal's example 5):
 * its people moved or suspended, its listings kept by the brokerage with
 * someone able to work on each, its positions ended and the office
 * deactivated, with one reason, all of it or none of it. Runs against the
 * test database.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { assistant, historyTransactional, member, office as officeTable, position, property, type Member, type Office } from "../src/db/schema";
import { appointAssistant } from "../src/lib/assistants";
import { asReviewed, transferListing } from "../src/lib/changing-hands";
import { createListing, getHistory, updateListing } from "../src/lib/listings";
import { getMarketTime } from "../src/lib/market-time";
import { createMember, getMemberHistory, moveMember, setCapabilities, setMemberStatus } from "../src/lib/members";
import { CLOSING_MOVED_ON, ClosingMovedOn, closeOffice, reviewClosing, type ClosingPlan, type ClosingReview } from "../src/lib/office-closing";
import { createOffice, setMainOffice } from "../src/lib/offices";
import { givePosition, positionsBearingOn } from "../src/lib/positions";

const run = Date.now();
let staff: Member;
let serial = 0;
const smtp = process.env.SMTP_URL;

const addOffice = async (mainOfficeKey = "") => {
  const n = ++serial;
  return createOffice(staff, { name: `Zz Closing ${run} ${n}`, officeId: `ZK${run}-${n}`, phone: "", city: "", state: "", mainOfficeKey });
};
const add = async (in_: Office | null, role: "agent" | "brokerage" | "staff" = "agent") => {
  const n = ++serial;
  return (await createMember(staff, { firstName: "Closing", lastName: `Member${String(n).padStart(4, "0")}`, email: `closing-${run}-${n}@osmls.example`, memberId: `ZL${run}-${n}`, role, officeKey: in_?.OfficeKey ?? "", phone: "" })).member;
};
const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "400000", ListingContractDate: "2026-01-15", ExpirationDate: "2999-12-31",
  StreetNumber: "12", StreetName: `Closing Test Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999", BedroomsTotal: "3", BathroomsTotalInteger: "2",
  ...changes,
});
const listing = async (agent: Member) => {
  const StreetNumber = String(++serial);
  const made = await createListing(agent, fields({ StreetNumber }));
  return { key: made.ListingKey, id: made.ListingId, edit: (changes: Record<string, unknown> = {}) => fields({ StreetNumber, ...changes }) };
};
const read = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0];
const who = async (m: Member) => (await db.select().from(member).where(eq(member.MemberKey, m.MemberKey)))[0];
const statusOf = async (o: Office) => (await db.select().from(officeTable).where(eq(officeTable.OfficeKey, o.OfficeKey)))[0].OfficeStatus;
/**
 * The plan as the screen would send it from what it showed: everyone to one office unless said otherwise.
 * `agentsListingsTo` gives every listing of an agent to one person, as ticking all of them and choosing once does.
 */
const planFrom = (review: ClosingReview, everyoneTo: Office | null, people: Record<string, unknown> = {}, agentsListingsTo: Record<string, unknown> = {}): ClosingPlan => ({
  brokerageKey: review.office.OsmlsBrokerageKey,
  everyone: everyoneTo?.OfficeKey ?? "",
  people: { ...Object.fromEntries(review.people.map((p) => [p.MemberKey, ""])), ...people },
  listingsTo: Object.fromEntries(review.listings.filter((l) => l.agentKey in agentsListingsTo).map((l) => [l.ListingKey, agentsListingsTo[l.agentKey]])),
  shownListings: review.listings.map((l) => `${l.ListingKey}@${l.asOf}`),
});
/** Everything a closing might touch, to show that a refused one touched none of it. */
const snapshot = async (o: Office, keys: string[]) => ({
  office: (await db.select().from(officeTable).where(eq(officeTable.OfficeKey, o.OfficeKey)))[0],
  people: await db.select().from(member).where(sql`${member.MemberMlsId} like ${`ZL${run}-%`}`).orderBy(member.MemberKey),
  listings: await db.select().from(property).where(sql`${property.ListingKey} in ${keys.length ? keys : [o.OfficeKey]}`).orderBy(property.ListingKey),
  positions: await db.select().from(position).where(eq(position.BrokerageKey, o.OsmlsBrokerageKey)).orderBy(position.PositionKey),
  assistants: await db.select().from(assistant).where(eq(assistant.BrokerageKey, o.OsmlsBrokerageKey)).orderBy(assistant.AssistantKey),
  history: (await db.execute(sql`select count(*)::int as n from "HistoryTransactional"`)).rows[0].n,
});
/** Harborview: a main office, the Hilltop branch that closes, and another branch; and another firm. */
const firm = async () => {
  const main = await addOffice();
  const [hilltop, lakeside] = [await addOffice(main.OfficeKey), await addOffice(main.OfficeKey)];
  const other = await addOffice();
  const broker = await add(main);
  await givePosition(staff, { memberKey: broker.MemberKey, position: "Responsible Broker", officeKey: main.OfficeKey, whole: true }, "Appointed");
  return { main, hilltop, lakeside, other, broker, mainAgent: await add(main), lakesideAgent: await add(lakeside) };
};

beforeAll(async () => {
  delete process.env.SMTP_URL;
  staff = (await db.select().from(member)).find((m) => m.MemberMlsId === "ST0001")!;
});
afterAll(async () => {
  process.env.SMTP_URL = smtp;
  await db.execute(sql`update "Member" set "MemberStatus" = 'Inactive' where "MemberMlsId" like ${`ZL${run}-%`}`);
  await pool.end();
});

describe("an office closes with twelve agents and forty listings (X8)", () => {
  it("in one sitting: all are moved or suspended, every listing stays the brokerage's with someone able to work on it, and all of it is on record with the one reason", async () => {
    const f = await firm();
    const agents: Member[] = [];
    for (let i = 0; i < 12; i++) agents.push(await add(f.hilltop));
    const support = await add(f.hilltop, "brokerage");
    // Forty listings among them, more to some than others. The last two agents are to be suspended.
    const listings: { key: string; id: string; agent: Member }[] = [];
    for (let i = 0; i < 40; i++) listings.push({ ...(await listing(agents[i % 12])), agent: agents[i % 12] });
    const [leavingA, leavingB] = [agents[10], agents[11]];
    // One of the leavers also has a listing serviced from another office, which a suspension would leave with nobody.
    const elsewhere = await listing(leavingA);
    await db.update(property).set({ ListOfficeKey: f.lakeside.OfficeKey }).where(eq(property.ListingKey, elsewhere.key));
    // Positions for the office, and an assistant, to see what becomes of them.
    await givePosition(staff, { memberKey: agents[0].MemberKey, position: "Manager", officeKey: f.hilltop.OfficeKey }, "Appointed");
    await givePosition(staff, { memberKey: support.MemberKey, position: "Administrator", officeKey: f.hilltop.OfficeKey }, "Appointed");
    await appointAssistant(staff, agents[1].MemberKey, support.MemberKey, "Appointed");
    await appointAssistant(staff, leavingA.MemberKey, support.MemberKey, "Appointed");
    const market = await getMarketTime(listings.map((l) => l.key));
    const historyBefore = (await db.execute(sql`select coalesce(max("OsmlsSequence"), 0)::int as n from "HistoryTransactional"`)).rows[0].n as number;

    // One screen shows the thirteen people and the forty-one listings.
    const review = (await reviewClosing(staff, f.hilltop.OfficeKey))!;
    expect([review.stopped, review.people.length, review.listings.length]).toEqual([null, 13, 41]);
    expect(review.offices.map((o) => o.OfficeKey).sort()).toEqual([f.main.OfficeKey, f.lakeside.OfficeKey].sort());

    // Everyone to the main office, but one to Lakeside and two suspended; the leavers' listings to two agents who are staying.
    const result = await closeOffice(
      staff,
      f.hilltop.OfficeKey,
      planFrom(review, f.main, { [agents[2].MemberKey]: f.lakeside.OfficeKey, [leavingA.MemberKey]: "suspend", [leavingB.MemberKey]: "suspend" }, { [leavingA.MemberKey]: agents[0].MemberKey, [leavingB.MemberKey]: f.lakesideAgent.MemberKey }),
      "Hilltop office closed on 31 March",
    );
    const givenAway = listings.filter((l) => l.agent === leavingA || l.agent === leavingB).length + 1;
    expect(result).toEqual({ moved: 11, suspended: 2, given: givenAway, followed: 40 - (givenAway - 1) });

    // Nobody is in the closed office, and it is closed.
    expect(await statusOf(f.hilltop)).toBe("Inactive");
    expect((await db.select().from(member).where(sql`${member.OfficeKey} = ${f.hilltop.OfficeKey} and ${member.MemberStatus} = 'Active'`)).length).toBe(0);
    for (const a of agents.slice(0, 10)) expect(await who(a)).toMatchObject({ MemberStatus: "Active", OfficeKey: a === agents[2] ? f.lakeside.OfficeKey : f.main.OfficeKey });
    expect(await who(support)).toMatchObject({ MemberStatus: "Active", OfficeKey: f.main.OfficeKey });
    for (const a of [leavingA, leavingB]) expect((await who(a)).MemberStatus).toBe("Inactive");

    // Every listing is still Harborview's, serviced from an open office, with an agent who can work on it.
    for (const l of [...listings, { ...elsewhere, agent: leavingA }]) {
      const now = await read(l.key);
      const agent = (await db.select().from(member).where(eq(member.MemberKey, now.ListAgentKey)))[0];
      expect(now.OsmlsBrokerageKey).toBe(f.hilltop.OsmlsBrokerageKey);
      expect([agent.MemberStatus, agent.OsmlsRole, now.ListOfficeKey]).toEqual(["Active", "agent", agent.OfficeKey]);
      expect(now.ListOfficeKey).not.toBe(f.hilltop.OfficeKey);
      const expected = l.agent === leavingA ? agents[0] : l.agent === leavingB ? f.lakesideAgent : l.agent;
      expect(now.ListAgentKey).toBe(expected.MemberKey);
      expect(now.StandardStatus).toBe("Active");
    }
    // The agents who stayed work their listings as before; the one given a leaver's works that.
    await updateListing(agents[3], listings[3].key, fields({ StreetNumber: (await read(listings[3].key)).StreetNumber, ListPrice: "401000" }));
    await updateListing(agents[0], listings[10].key, fields({ StreetNumber: (await read(listings[10].key)).StreetNumber, ListPrice: "402000" }));
    // Days on market are as they were.
    const after = await getMarketTime(listings.map((l) => l.key));
    for (const l of listings) expect(after.get(l.key)).toEqual(market.get(l.key));

    // Positions held for the office have ended; the brokerage's responsible broker is as before.
    expect((await positionsBearingOn(db, f.hilltop.OfficeKey)).map((p) => [p.Position, p.MemberKey])).toEqual([["Responsible Broker", f.broker.MemberKey]]);
    // The assistant of an agent who stayed is still theirs; the suspended agent's ended.
    const assists = await db.select().from(assistant).where(eq(assistant.AssistantMemberKey, support.MemberKey));
    expect(assists.map((a) => [a.AgentKey === agents[1].MemberKey ? "stayed" : "suspended", a.Status]).sort()).toEqual([["stayed", "Active"], ["suspended", "Ended"]]);

    // Every change is on record, by the one person, with the one reason.
    const written = (await db.select().from(historyTransactional).where(sql`${historyTransactional.OsmlsSequence} > ${historyBefore}`)).filter((h) => h.ChangedByMemberKey === staff.MemberKey);
    const reasons = new Set(written.map((h) => h.OsmlsCorrectionReason));
    expect([...reasons].sort()).toEqual(["Hilltop office closed on 31 March", `${f.hilltop.OfficeName} closed. Hilltop office closed on 31 March`, "Suspended. Hilltop office closed on 31 March"].sort());
    expect(written.filter((h) => h.ChangeType === "Office Move")).toHaveLength(11);
    expect(written.filter((h) => h.ChangeType === "Suspended")).toHaveLength(2);
    expect(written.filter((h) => h.ChangeType === "Deactivated")).toHaveLength(1);
    expect(written.filter((h) => h.ChangeType === "Reassigned" && h.FieldName === "ListAgentKey")).toHaveLength(givenAway);
    expect((await getHistory(listings[3].key)).find((h) => h.entry.ChangeType === "Reassigned")!.entry).toMatchObject({ FieldName: "ListOfficeKey", OsmlsStaffCorrection: true, OsmlsCorrectionReason: "Hilltop office closed on 31 March" });
    expect((await getMemberHistory(staff, agents[4].MemberKey))![0].entry).toMatchObject({ ChangeType: "Office Move", OsmlsCorrectionReason: "Hilltop office closed on 31 March" });
  });
});

describe("all of it, or none of it", () => {
  const scene = async () => {
    const f = await firm();
    const [stays, goes] = [await add(f.hilltop), await add(f.hilltop)];
    const [staysListing, goesListing] = [await listing(stays), await listing(goes)];
    await givePosition(staff, { memberKey: stays.MemberKey, position: "Manager", officeKey: f.hilltop.OfficeKey }, "Appointed");
    return { ...f, stays, goes, staysListing, goesListing, keys: [staysListing.key, goesListing.key] };
  };

  it("nothing is saved when one part of the plan cannot be done", async () => {
    const s = await scene();
    const review = (await reviewClosing(staff, s.hilltop.OfficeKey))!;
    const before = await snapshot(s.hilltop, s.keys);
    const good = planFrom(review, s.main, { [s.goes.MemberKey]: "suspend" }, { [s.goes.MemberKey]: s.stays.MemberKey });
    const refused = async (plan: ClosingPlan, reason: unknown, error: Record<string, unknown> | string) => {
      const attempt = closeOffice(staff, s.hilltop.OfficeKey, plan, reason);
      if (typeof error === "string") await expect(attempt).rejects.toThrow(error);
      else await expect(attempt).rejects.toMatchObject({ fieldErrors: error });
      expect(await snapshot(s.hilltop, s.keys)).toEqual(before);
    };
    await refused(good, " ", "Give a reason.");
    // Someone with nowhere to go.
    await refused(planFrom(review, null, { [s.goes.MemberKey]: "suspend" }, { [s.goes.MemberKey]: s.stays.MemberKey }), "Why", { everyone: "Choose what happens to everyone, or choose for each person below." });
    // Nothing is assumed for anyone: with no choice at all, nobody is moved and nobody suspended.
    await refused(planFrom(review, null), "Why", { everyone: "Choose what happens to everyone, or choose for each person below." });
    await refused({ ...planFrom(review, null), everyone: undefined }, "Why", { everyone: "Choose what happens to everyone, or choose for each person below." });
    await refused({ ...good, everyone: "not an office" }, "Why", { [`person.${s.stays.MemberKey}`]: "Choose the office they go to, or suspend them." });
    await refused({ ...good, people: { ...good.people, [s.stays.MemberKey]: s.hilltop.OfficeKey } }, "Why", { [`person.${s.stays.MemberKey}`]: "Choose the office they go to, or suspend them." });
    // To another brokerage's office: that is leaving the firm, which is not done here.
    await refused({ ...good, people: { ...good.people, [s.stays.MemberKey]: s.other.OfficeKey } }, "Why", { [`person.${s.stays.MemberKey}`]: expect.stringContaining("is with another brokerage.") });
    // A suspended agent's listing with nobody chosen, or given to someone who is also being suspended, or to another firm's agent.
    await refused({ ...good, listingsTo: {} }, "Why", { [`listing.${s.goesListing.key}`]: `Choose who takes listing ${s.goesListing.id}. ${s.goes.MemberFullName} cannot work on it.` });
    const both = { ...good, people: { ...good.people, [s.stays.MemberKey]: "suspend" } };
    await refused({ ...both, listingsTo: { [s.goesListing.key]: s.stays.MemberKey, [s.staysListing.key]: s.goes.MemberKey } }, "Why", { [`listing.${s.goesListing.key}`]: expect.stringContaining("not one being suspended here") });
    // Someone staying, with another agent named for their listings: said, not quietly ignored.
    await refused({ ...good, listingsTo: { ...good.listingsTo, [s.staysListing.key]: s.mainAgent.MemberKey } }, "Why", {
      [`listing.${s.staysListing.key}`]: `${s.stays.MemberFullName} is staying, so listing ${s.staysListing.id} stays with them. Choose nobody for it, or suspend them.`,
    });
    const outsider = await add(s.other);
    const beforeOutsider = await snapshot(s.hilltop, s.keys);
    await expect(closeOffice(staff, s.hilltop.OfficeKey, { ...good, listingsTo: { [s.goesListing.key]: outsider.MemberKey } }, "Why")).rejects.toMatchObject({ fieldErrors: { [`listing.${s.goesListing.key}`]: expect.stringContaining("active with this brokerage") } });
    expect(await snapshot(s.hilltop, s.keys)).toEqual(beforeOutsider);
    // Put right, it is done, and the manager's position for the office is ended with it.
    expect(await closeOffice(staff, s.hilltop.OfficeKey, good, "Closed")).toEqual({ moved: 1, suspended: 1, given: 1, followed: 1 });
    expect(await statusOf(s.hilltop)).toBe("Inactive");
    expect((await read(s.goesListing.key)).ListAgentKey).toBe(s.stays.MemberKey);
    expect((await db.select().from(position).where(eq(position.MemberKey, s.stays.MemberKey)))[0].EndTimestamp).not.toBeNull();
  });

  it("nothing is saved when a late step fails after earlier ones were made: the moves already written are undone", async () => {
    const s = await scene();
    const review = (await reviewClosing(staff, s.hilltop.OfficeKey))!;
    const before = await snapshot(s.hilltop, s.keys);
    // The plan passes every check on people, moves both, and then fails on the listings: an agent who does not exist.
    const plan = planFrom(review, s.main, {}, {});
    await db.update(member).set({ OsmlsRole: "brokerage" }).where(eq(member.MemberKey, s.goes.MemberKey));
    const withOneNotAnAgent = await snapshot(s.hilltop, s.keys);
    await expect(closeOffice(staff, s.hilltop.OfficeKey, { ...plan, listingsTo: { [s.goesListing.key]: "11111111-1111-4111-8111-111111111111" } }, "Why")).rejects.toThrow("Check what is marked in red. Nothing was saved.");
    // Both people are still in the office, though their moves had been written inside the closing.
    expect(await snapshot(s.hilltop, s.keys)).toEqual(withOneNotAnAgent);
    expect((await who(s.stays)).OfficeKey).toBe(s.hilltop.OfficeKey);
    expect(before.office.OfficeStatus).toBe("Active");
  });

  it("is what staff were shown: someone joining, someone leaving, or a listing changing since, and nothing is saved", async () => {
    const s = await scene();
    const fresh = async () => planFrom((await reviewClosing(staff, s.hilltop.OfficeKey))!, s.main);
    const refusedAsChanged = async (plan: ClosingPlan) => {
      const before = await snapshot(s.hilltop, s.keys);
      const attempt = closeOffice(staff, s.hilltop.OfficeKey, plan, "Closed");
      await expect(attempt).rejects.toBeInstanceOf(ClosingMovedOn);
      await expect(attempt).rejects.toThrow(CLOSING_MOVED_ON);
      expect(await snapshot(s.hilltop, s.keys)).toEqual(before);
    };
    // Someone is added to the office after staff looked.
    let plan = await fresh();
    const late = await add(s.hilltop);
    await refusedAsChanged(plan);
    // Someone staff planned for has gone.
    plan = await fresh();
    await moveMember(staff, late.MemberKey, s.main.OfficeKey, "Moved");
    await refusedAsChanged(plan);
    // A listing was edited, a new one entered, one ended.
    plan = await fresh();
    await updateListing(s.stays, s.staysListing.key, s.staysListing.edit({ ListPrice: "410000" }));
    await refusedAsChanged(plan);
    plan = await fresh();
    const entered = await listing(s.goes);
    await refusedAsChanged(plan);
    plan = await fresh();
    await updateListing(staff, entered.key, entered.edit({ StandardStatus: "Canceled" }), "Canceled");
    await refusedAsChanged(plan);
    // A plan that names a listing the closing does not touch, or none of them.
    plan = await fresh();
    await refusedAsChanged({ ...plan, shownListings: [] });
    await refusedAsChanged({ ...plan, people: { ...plan.people, [s.mainAgent.MemberKey]: s.main.OfficeKey } });
    // As shown, it is done.
    expect(await closeOffice(staff, s.hilltop.OfficeKey, await fresh(), "Closed")).toMatchObject({ moved: 2, suspended: 0 });
  });
});

describe("what staff chose, and of the office they were shown", () => {
  it("everyone's fate is chosen by staff: for all, or for each, and with each choice their own it needs none for all", async () => {
    const f = await firm();
    const [one, two] = [await add(f.hilltop), await add(f.hilltop)];
    const review = (await reviewClosing(staff, f.hilltop.OfficeKey))!;
    // Each person chosen for by name, and nothing chosen for everyone.
    expect(await closeOffice(staff, f.hilltop.OfficeKey, planFrom(review, null, { [one.MemberKey]: f.main.OfficeKey, [two.MemberKey]: "suspend" }), "Closed")).toMatchObject({ moved: 1, suspended: 1 });
    expect([(await who(one)).OfficeKey, (await who(two)).MemberStatus]).toEqual([f.main.OfficeKey, "Inactive"]);
  });

  it("an office with nobody to move and no listings is still not closed on a look at it under another brokerage", async () => {
    const f = await firm();
    const person = await add(f.hilltop, "brokerage");
    // Staff look at Hilltop as Harborview's: no listings, one person, to be suspended.
    const review = (await reviewClosing(staff, f.hilltop.OfficeKey))!;
    const plan = planFrom(review, null, { [person.MemberKey]: "suspend" });
    expect(review.listings).toEqual([]);
    // Meanwhile Hilltop goes to another brokerage.
    await setMainOffice(staff, f.hilltop.OfficeKey, f.other.OfficeKey, "Sold");
    const before = await snapshot(f.hilltop, []);
    const attempt = closeOffice(staff, f.hilltop.OfficeKey, plan, "Closed");
    await expect(attempt).rejects.toBeInstanceOf(ClosingMovedOn);
    await expect(attempt).rejects.toThrow(CLOSING_MOVED_ON);
    expect(await snapshot(f.hilltop, [])).toEqual({ ...before, office: (await db.select().from(officeTable).where(eq(officeTable.OfficeKey, f.hilltop.OfficeKey)))[0] });
    expect([await statusOf(f.hilltop), (await who(person)).MemberStatus]).toEqual(["Active", "Active"]);
    // Nor with no brokerage said at all.
    await expect(closeOffice(staff, f.hilltop.OfficeKey, { ...plan, brokerageKey: undefined }, "Closed")).rejects.toBeInstanceOf(ClosingMovedOn);
    // Looked at again, as the other firm's office, it is closed.
    const again = (await reviewClosing(staff, f.hilltop.OfficeKey))!;
    expect(again.office.OsmlsBrokerageKey).toBe(f.other.OsmlsBrokerageKey);
    expect(await closeOffice(staff, f.hilltop.OfficeKey, planFrom(again, null, { [person.MemberKey]: "suspend" }), "Closed")).toMatchObject({ suspended: 1 });
  });
});

describe("a suspended agent's listings, listing by listing", () => {
  it("go to one agent, or are divided among several, each recorded; and every one must have someone", async () => {
    const f = await firm();
    const [leaving, alsoLeaving, takerA, takerB] = [await add(f.hilltop), await add(f.hilltop), await add(f.hilltop), await add(f.hilltop)];
    const theirs = [await listing(leaving), await listing(leaving), await listing(leaving), await listing(leaving)];
    const others = [await listing(alsoLeaving), await listing(alsoLeaving)];
    const kept = await listing(takerA);
    const review = (await reviewClosing(staff, f.hilltop.OfficeKey))!;
    const base = planFrom(review, f.main, { [leaving.MemberKey]: "suspend", [alsoLeaving.MemberKey]: "suspend" });
    const keys = [...theirs, ...others, kept].map((l) => l.key);
    // Two to one agent, one to another, one to an agent of another office; the second agent's both to one person.
    const divided = {
      [theirs[0].key]: takerA.MemberKey, [theirs[1].key]: takerA.MemberKey, [theirs[2].key]: takerB.MemberKey, [theirs[3].key]: f.lakesideAgent.MemberKey,
      [others[0].key]: takerB.MemberKey, [others[1].key]: takerB.MemberKey,
    };
    const before = await snapshot(f.hilltop, keys);
    const refused = async (listingsTo: Record<string, unknown>, error: Record<string, unknown>) => {
      await expect(closeOffice(staff, f.hilltop.OfficeKey, { ...base, listingsTo }, "Closed")).rejects.toMatchObject({ fieldErrors: error });
      expect(await snapshot(f.hilltop, keys)).toEqual(before);
    };
    // One of the six left without anyone: that one is named, and nothing is saved, the five that had someone included.
    const oneMissing = Object.fromEntries(Object.entries(divided).filter(([key]) => key !== theirs[2].key));
    await refused(oneMissing, { [`listing.${theirs[2].key}`]: `Choose who takes listing ${theirs[2].id}. ${leaving.MemberFullName} cannot work on it.` });
    // Given to its own suspended agent, or to the other one being suspended.
    await refused({ ...divided, [theirs[0].key]: leaving.MemberKey }, { [`listing.${theirs[0].key}`]: expect.stringContaining("not one being suspended here") });
    await refused({ ...divided, [theirs[0].key]: alsoLeaving.MemberKey }, { [`listing.${theirs[0].key}`]: expect.stringContaining("not one being suspended here") });
    // A listing of someone staying, with another agent named for it.
    await refused({ ...divided, [kept.key]: takerB.MemberKey }, { [`listing.${kept.key}`]: `${takerA.MemberFullName} is staying, so listing ${kept.id} stays with them. Choose nobody for it, or suspend them.` });
    // A recipient named for a listing the closing does not touch.
    const elsewhere = await listing(f.mainAgent);
    const withElsewhere = await snapshot(f.hilltop, keys);
    await expect(closeOffice(staff, f.hilltop.OfficeKey, { ...base, listingsTo: { ...divided, [elsewhere.key]: takerA.MemberKey } }, "Closed")).rejects.toBeInstanceOf(ClosingMovedOn);
    expect((await read(elsewhere.key)).ListAgentKey).toBe(f.mainAgent.MemberKey);
    expect(await snapshot(f.hilltop, keys)).toEqual(withElsewhere);

    expect(await closeOffice(staff, f.hilltop.OfficeKey, { ...base, listingsTo: divided }, "Hilltop closed")).toEqual({ moved: 2, suspended: 2, given: 6, followed: 1 });
    expect((await Promise.all([...theirs, ...others].map((l) => read(l.key)))).map((l) => l.ListAgentKey)).toEqual([
      takerA.MemberKey, takerA.MemberKey, takerB.MemberKey, f.lakesideAgent.MemberKey, takerB.MemberKey, takerB.MemberKey,
    ]);
    // Each is serviced from its new agent's office, still the brokerage's, and each reassignment is on record with the one reason.
    expect((await read(theirs[3].key)).ListOfficeKey).toBe(f.lakeside.OfficeKey);
    for (const l of [...theirs, ...others]) {
      const now = await read(l.key);
      expect([now.OsmlsBrokerageKey, now.ListOfficeKey === f.hilltop.OfficeKey]).toEqual([f.hilltop.OsmlsBrokerageKey, false]);
      expect((await getHistory(l.key)).find((h) => h.entry.FieldName === "ListAgentKey")!.entry).toMatchObject({ ChangeType: "Reassigned", OsmlsCorrectionReason: "Hilltop closed", ChangedByMemberKey: staff.MemberKey });
    }
    expect((await read(kept.key)).ListAgentKey).toBe(takerA.MemberKey);
  });
});

describe("who may close an office, and what must be dealt with first", () => {
  it("is for staff who hold both Manage offices and Manage members; for no one else", async () => {
    const f = await firm();
    const agent = await add(f.hilltop);
    const made = await listing(agent);
    const review = (await reviewClosing(staff, f.hilltop.OfficeKey))!;
    const plan = planFrom(review, f.main);
    const limited = async (held: string[]) => {
      const one = await add(null, "staff");
      await setCapabilities(staff, one.MemberKey, held, "For the test");
      return (await db.select().from(member).where(eq(member.MemberKey, one.MemberKey)))[0];
    };
    const before = await snapshot(f.hilltop, [made.key]);
    for (const who_ of [agent, f.broker, null, await limited(["offices"]), await limited(["members"]), await limited(["settings", "staff"]), { ...staff, MemberStatus: "Inactive" }]) {
      expect(await reviewClosing(who_, f.hilltop.OfficeKey)).toBeNull();
      await expect(closeOffice(who_, f.hilltop.OfficeKey, plan, "Closed")).rejects.toThrow("Not found.");
    }
    expect({ ...(await snapshot(f.hilltop, [made.key])), people: [], history: 0 }).toEqual({ ...before, people: [], history: 0 });
    expect(await closeOffice(await limited(["offices", "members"]), f.hilltop.OfficeKey, plan, "Closed")).toMatchObject({ moved: 1, followed: 1 });
  });

  it("is refused while the office has an active branch, or services listings another brokerage holds, and says so on the screen", async () => {
    const f = await firm();
    // The main office has two active branches.
    const main = (await reviewClosing(staff, f.main.OfficeKey))!;
    expect(main.stopped).toContain("This main office has 2 active branches");
    await expect(closeOffice(staff, f.main.OfficeKey, planFrom(main, f.lakeside), "Closed")).rejects.toThrow("This main office has 2 active branches");
    expect(await statusOf(f.main)).toBe("Active");
    // Hilltop came from another firm, and still services a listing that firm holds.
    const [agent] = [await add(f.other)];
    const left = await listing(agent);
    const moving = await addOffice(f.other.OfficeKey);
    await moveMember(staff, agent.MemberKey, moving.OfficeKey, "To the new branch");
    await db.update(property).set({ ListOfficeKey: moving.OfficeKey }).where(eq(property.ListingKey, left.key));
    await setMainOffice(staff, moving.OfficeKey, f.main.OfficeKey, "Sold to Harborview", true);
    const review = (await reviewClosing(staff, moving.OfficeKey))!;
    expect(review.stopped).toContain("1 open listing serviced from this office is held by another brokerage.");
    await expect(closeOffice(staff, moving.OfficeKey, planFrom(review, f.main), "Closed")).rejects.toThrow("held by another brokerage");
    expect((await who(agent)).OfficeKey).toBe(moving.OfficeKey);
    // Transferred here, the office can be closed, and the listing follows its agent.
    const l = await read(left.key);
    await transferListing(staff, left.key, { agentKey: agent.MemberKey, brokerageKey: f.main.OsmlsBrokerageKey, asOf: asReviewed(l) }, "Seller agreed", "Both brokers");
    expect(await closeOffice(staff, moving.OfficeKey, planFrom((await reviewClosing(staff, moving.OfficeKey))!, f.main), "Closed")).toEqual({ moved: 1, suspended: 0, given: 0, followed: 1 });
    expect((await read(left.key)).ListOfficeKey).toBe(f.main.OfficeKey);
    // An office already closed is not closed again.
    await expect(closeOffice(staff, moving.OfficeKey, { brokerageKey: f.main.OsmlsBrokerageKey, people: {}, listingsTo: {}, shownListings: [] }, "Again")).rejects.toThrow("is already inactive.");
  });

  it("deals with a listing serviced from the office whose agent has already gone: it is given to someone, never left", async () => {
    const f = await firm();
    const [stays, gone] = [await add(f.hilltop), await add(f.hilltop)];
    const orphan = await listing(gone);
    await setMemberStatus(staff, gone.MemberKey, "Inactive", "Left last month");
    const review = (await reviewClosing(staff, f.hilltop.OfficeKey))!;
    expect(review.listings).toMatchObject([{ ListingKey: orphan.key, agentHere: false, agentCanAct: false, servicedHere: true }]);
    await expect(closeOffice(staff, f.hilltop.OfficeKey, planFrom(review, f.main), "Closed")).rejects.toMatchObject({ fieldErrors: { [`listing.${orphan.key}`]: expect.stringContaining("cannot work on it.") } });
    expect(await statusOf(f.hilltop)).toBe("Active");
    expect(await closeOffice(staff, f.hilltop.OfficeKey, planFrom(review, f.main, {}, { [gone.MemberKey]: stays.MemberKey }), "Closed")).toEqual({ moved: 1, suspended: 0, given: 1, followed: 0 });
    expect(await read(orphan.key)).toMatchObject({ ListAgentKey: stays.MemberKey, ListOfficeKey: f.main.OfficeKey });
  });
});
