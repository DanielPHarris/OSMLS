import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db";
import { brokerage, member, office, property, type Member, type Office, type Property } from "../db/schema";
import { can } from "./access";
import { asReviewed, giveListingIn } from "./changing-hands";
import { ListingError } from "./listings";
import { STANDARD_STATUSES } from "./lookups";
import { actingStaff, checkedReason, moveMemberIn, suspendIn, takeAuthorityTurn } from "./members";
import { deactivateIn } from "./offices";
import { endPositionsForOffice } from "./positions";
import { isTerminal } from "./rules/status";

/*
 * Closing an office in one sitting.
 *
 * MLS staff say, on one screen, what becomes of everyone in the office and of
 * every listing the closing touches, and give one reason. Then all of it is
 * done, or none of it:
 *
 * - each person active in the office is moved to another office of the same
 *   brokerage, or suspended;
 * - each listing stays with the brokerage that holds it. One whose agent is
 *   staying follows that agent to the office they go to. One whose agent is
 *   suspended, or cannot work on it, is given to another of the brokerage's
 *   agents, whom staff choose listing by listing: all of one agent's to one
 *   person, or divided among several;
 * - positions held for the office end, and the office is deactivated.
 *
 * It is one transaction. If any part cannot be done, nothing is saved: nobody
 * is left in a closed office, and no open listing is left serviced from one or
 * with nobody able to work on it. It is checked again before it is committed.
 *
 * What is done is what staff were shown: the people and listings named in the
 * plan must be exactly those the closing touches, each listing as it stood. If
 * anything has changed, nothing is saved and they look again.
 *
 * Nothing here is a new power. Each step is the one staff could take by
 * itself (members.ts, changing-hands.ts, offices.ts), with the same checks and
 * the same record, and the same reason on every one.
 */

const OPEN: string[] = STANDARD_STATUSES.filter((s) => !isTerminal(s));
const notFound = () => new ListingError("Not found.");
const isKey = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
export const CLOSING_MOVED_ON = "This office, its people or its listings have changed since you looked. Nothing was saved. They are shown as they are now: go through them again.";
export class ClosingMovedOn extends ListingError {}

type Reader = Pick<typeof db, "select">;
/** Members by key, where there may be none to ask for. */
const membersAmong = (keys: readonly string[]) => (keys.length > 0 ? inArray(member.MemberKey, [...keys]) : sql`false`);

/** Everyone active in the office: those a closing must move or suspend. */
const peopleIn = (reader: Reader, officeKey: string) =>
  reader
    .select()
    .from(member)
    .where(and(eq(member.OfficeKey, officeKey), eq(member.MemberStatus, "Active"), inArray(member.OsmlsRole, ["agent", "brokerage"])))
    .orderBy(asc(member.MemberLastName), asc(member.MemberFirstName), asc(member.MemberKey));

/**
 * The open listings a closing touches, all held by the office's brokerage:
 * those serviced from the office, and those of the agents in it wherever they
 * are serviced from, since an agent who is suspended leaves all of theirs
 * with nobody.
 */
const listingsTouched = (reader: Reader, at: Office, people: readonly Member[]) =>
  reader
    .select()
    .from(property)
    .where(
      and(
        eq(property.OsmlsBrokerageKey, at.OsmlsBrokerageKey),
        inArray(property.StandardStatus, OPEN),
        or(eq(property.ListOfficeKey, at.OfficeKey), people.length > 0 ? inArray(property.ListAgentKey, people.map((p) => p.MemberKey)) : sql`false`),
      ),
    )
    .orderBy(asc(property.ListingId), asc(property.ListingKey));

/** Whether a member can work on a listing as its agent: active, an agent, and in an office of the brokerage that holds it. */
async function canActOn(reader: Reader, agentKey: string, brokerageKey: string): Promise<boolean> {
  const [row] = await reader
    .select({ status: member.MemberStatus, role: member.OsmlsRole, brokerage: office.OsmlsBrokerageKey })
    .from(member)
    .leftJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(eq(member.MemberKey, agentKey));
  return row != null && row.status === "Active" && row.role === "agent" && row.brokerage === brokerageKey;
}

/** What stops an office being closed at all, until it is dealt with by itself. Null where nothing does. */
async function whatStops(reader: Reader, at: Office): Promise<string | null> {
  if (at.OfficeStatus !== "Active") return `${at.OfficeName} is already inactive.`;
  const branches = await reader.select({ name: office.OfficeName }).from(office).where(and(eq(office.MainOfficeKey, at.OfficeKey), eq(office.OfficeStatus, "Active"))).orderBy(asc(office.OfficeName));
  if (branches.length > 0)
    return `This main office has ${branches.length} active ${branches.length === 1 ? "branch" : "branches"} (${branches.map((b) => b.name).join(", ")}). Deactivate or regroup them first.`;
  const [{ n }] = await reader
    .select({ n: sql<number>`count(*)::int` })
    .from(property)
    .where(and(eq(property.ListOfficeKey, at.OfficeKey), inArray(property.StandardStatus, OPEN), sql`${property.OsmlsBrokerageKey} <> ${at.OsmlsBrokerageKey}`));
  if (n > 0)
    return `${n} open ${n === 1 ? "listing" : "listings"} serviced from this office ${n === 1 ? "is" : "are"} held by another brokerage. Transfer ${n === 1 ? "it" : "them"} here, or have that brokerage reassign ${n === 1 ? "it" : "them"}, before closing the office.`;
  return null;
}

export type ClosingReview = {
  office: Office;
  /** The brokerage the office belongs to as shown: `office.OsmlsBrokerageKey`, which the closing is then held to. */
  brokerageName: string;
  /** What must be dealt with first. When set, the office cannot be closed yet and there is nothing to choose. */
  stopped: string | null;
  people: { MemberKey: string; name: string; memberId: string; role: string }[];
  /** Other active offices of the same brokerage: where its people can go. */
  offices: { OfficeKey: string; OfficeName: string }[];
  listings: { ListingKey: string; ListingId: string; UnparsedAddress: string; StandardStatus: string; agentKey: string; agentName: string; agentHere: boolean; agentCanAct: boolean; servicedHere: boolean; asOf: string }[];
  /** Active agents of the brokerage, in or out of this office: who a listing can be given to. */
  agents: { MemberKey: string; name: string; memberId: string; officeName: string; here: boolean }[];
};

/** What closing an office would touch, for the one screen staff decide it on. Null for anyone who may not close one. */
export async function reviewClosing(actor: Member | null, officeKey: unknown): Promise<ClosingReview | null> {
  if (!can(actor, "offices") || !can(actor, "members") || !isKey(officeKey)) return null;
  return db.transaction(
    async (tx) => {
      const [at] = await tx.select().from(office).where(eq(office.OfficeKey, officeKey));
      if (!at) return null;
      const [firm] = await tx.select().from(brokerage).where(eq(brokerage.BrokerageKey, at.OsmlsBrokerageKey));
      const people = await peopleIn(tx, at.OfficeKey);
      const touched = await listingsTouched(tx, at, people);
      const agentRows = await tx
        .select({ MemberKey: member.MemberKey, name: member.MemberFullName, memberId: member.MemberMlsId, OfficeKey: office.OfficeKey, officeName: office.OfficeName })
        .from(member)
        .innerJoin(office, eq(office.OfficeKey, member.OfficeKey))
        .where(and(eq(office.OsmlsBrokerageKey, at.OsmlsBrokerageKey), eq(member.MemberStatus, "Active"), eq(member.OsmlsRole, "agent")))
        .orderBy(asc(member.MemberLastName), asc(member.MemberFirstName));
      const names = new Map((await tx.select({ k: member.MemberKey, n: member.MemberFullName }).from(member).where(membersAmong([...new Set(touched.map((l) => l.ListAgentKey))]))).map((r) => [r.k, r.n]));
      const listings = [];
      for (const l of touched)
        listings.push({
          ListingKey: l.ListingKey, ListingId: l.ListingId, UnparsedAddress: l.UnparsedAddress, StandardStatus: l.StandardStatus, agentKey: l.ListAgentKey, agentName: names.get(l.ListAgentKey) ?? "",
          agentHere: people.some((p) => p.MemberKey === l.ListAgentKey), agentCanAct: await canActOn(tx, l.ListAgentKey, at.OsmlsBrokerageKey), servicedHere: l.ListOfficeKey === at.OfficeKey, asOf: asReviewed(l),
        });
      return {
        office: at,
        brokerageName: firm.BrokerageName,
        stopped: await whatStops(tx, at),
        people: people.map((p) => ({ MemberKey: p.MemberKey, name: p.MemberFullName, memberId: p.MemberMlsId, role: p.OsmlsRole })),
        offices: await tx
          .select({ OfficeKey: office.OfficeKey, OfficeName: office.OfficeName })
          .from(office)
          .where(and(eq(office.OsmlsBrokerageKey, at.OsmlsBrokerageKey), eq(office.OfficeStatus, "Active"), sql`${office.OfficeKey} <> ${at.OfficeKey}`))
          .orderBy(asc(office.OfficeName)),
        listings,
        agents: agentRows.map((a) => ({ MemberKey: a.MemberKey, name: a.name, memberId: a.memberId, officeName: a.officeName, here: a.OfficeKey === at.OfficeKey })),
      };
    },
    { isolationLevel: "repeatable read" },
  );
}

/**
 * What staff decided:
 * - `brokerageKey`: the brokerage the office was shown as belonging to;
 * - `everyone`: what becomes of everyone not chosen for by name: an office, or "suspend". Staff choose it: nothing is
 *   chosen for them;
 * - `people`: each person active in the office, with the office they go to, "suspend", or nothing for "as everyone";
 * - `listingsTo`: for each listing that needs another agent, by its key, the agent it is given to;
 * - `shownListings`: the listings the closing touches, each as "key@moment it was shown at".
 */
export type ClosingPlan = { brokerageKey: unknown; everyone?: unknown; people: Record<string, unknown>; listingsTo: Record<string, unknown>; shownListings: unknown };

/**
 * Closes an office: everything the plan says, the office's positions, and the
 * deactivation, with one reason, in one transaction. For MLS staff who hold
 * both "Manage offices" and "Manage members", since it does what each allows.
 * Returns what was done.
 */
export async function closeOffice(actor: Member | null, officeKey: unknown, plan: ClosingPlan, reason: unknown): Promise<{ moved: number; suspended: number; given: number; followed: number }> {
  if (!can(actor, "offices") || !can(actor, "members") || !isKey(officeKey)) throw notFound();
  const why = checkedReason(reason);
  const shown = new Map<string, string>();
  for (const given of Array.isArray(plan.shownListings) ? plan.shownListings : []) {
    const [key, asOf] = typeof given === "string" ? given.split("@") : [];
    if (key && isKey(key)) shown.set(key, asOf ?? "");
  }
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "offices");
    if (!can(by, "members")) throw notFound();
    const [at] = await tx.select().from(office).where(eq(office.OfficeKey, officeKey)).for("update");
    if (!at) throw notFound();
    // The office staff reviewed belonged to one brokerage: which offices its people could go to, which listings were its
    // brokerage's, and whose word closes it all follow from that. If it has gone to another since, it is looked at again.
    if (at.OsmlsBrokerageKey !== plan.brokerageKey) throw new ClosingMovedOn(CLOSING_MOVED_ON);
    const stopped = await whatStops(tx, at);
    if (stopped) throw new ListingError(stopped);

    // The people and the listings, held until it is done, and compared with what staff were shown.
    const people = await tx.select().from(member).where(membersAmong((await peopleIn(tx, at.OfficeKey)).map((p) => p.MemberKey))).orderBy(asc(member.MemberKey)).for("update");
    const touched = await listingsTouched(tx, at, people).for("update");
    const asShown =
      people.length === Object.keys(plan.people).length && people.every((p) => p.MemberKey in plan.people) && touched.length === shown.size && touched.every((l) => shown.get(l.ListingKey) === asReviewed(l));
    if (!asShown) throw new ClosingMovedOn(CLOSING_MOVED_ON);

    // 1. Everyone in the office: moved within the brokerage, or suspended.
    const out = { moved: 0, suspended: 0, given: 0, followed: 0 };
    const errors: Record<string, string> = {};
    const destinations = new Map<string, Office>();
    // What becomes of everyone is chosen, never assumed: with nobody's fate left to a default that staff did not pick.
    const chosenFor = (p: Member) => plan.people[p.MemberKey] || plan.everyone;
    if (people.some((p) => !chosenFor(p)))
      throw new ListingError("Check what is marked in red. Nothing was saved.", { everyone: "Choose what happens to everyone, or choose for each person below." });
    for (const p of people) {
      const choice = chosenFor(p);
      if (choice === "suspend") continue;
      const [to] = isKey(choice) ? await tx.select().from(office).where(eq(office.OfficeKey, choice)).for("share") : [];
      if (!to || to.OfficeKey === at.OfficeKey) errors[`person.${p.MemberKey}`] = "Choose the office they go to, or suspend them.";
      else if (to.OsmlsBrokerageKey !== at.OsmlsBrokerageKey) errors[`person.${p.MemberKey}`] = `${to.OfficeName} is with another brokerage. Here people go to another office of this one. Someone leaving for another firm is moved by themself, before the office is closed.`;
      else if (to.OfficeStatus !== "Active") errors[`person.${p.MemberKey}`] = `${to.OfficeName} is inactive. Choose an active office.`;
      else destinations.set(p.MemberKey, to);
    }
    if (Object.keys(errors).length > 0) throw new ListingError("Check what is marked in red. Nothing was saved.", errors);
    for (const p of people) {
      const to = destinations.get(p.MemberKey);
      if (to) await moveMemberIn(tx, by, p, to, why);
      else await suspendIn(tx, by, p, why);
      out[to ? "moved" : "suspended"]++;
    }

    // 2. The listings. Each stays with its brokerage: following its agent where they can still work on it, given to another where they cannot.
    const agentCan = new Map<string, boolean>();
    for (const l of touched) if (!agentCan.has(l.ListAgentKey)) agentCan.set(l.ListAgentKey, await canActOn(tx, l.ListAgentKey, at.OsmlsBrokerageKey));
    const names = new Map((await tx.select({ k: member.MemberKey, n: member.MemberFullName }).from(member).where(membersAmong([...agentCan.keys()]))).map((r) => [r.k, r.n]));
    // A recipient named for a listing the closing does not touch: what was sent is not of the office as it stands.
    if (Object.keys(plan.listingsTo).some((key) => !touched.some((l) => l.ListingKey === key))) throw new ClosingMovedOn(CLOSING_MOVED_ON);
    const fit = new Map<string, boolean>();
    for (const l of touched) {
      const to = plan.listingsTo[l.ListingKey];
      const name = names.get(l.ListAgentKey);
      if (agentCan.get(l.ListAgentKey)) {
        // Someone staying keeps their listings. Naming another agent for one is not quietly ignored: it is said, and put right.
        if (to) errors[`listing.${l.ListingKey}`] = `${name} is staying, so listing ${l.ListingId} stays with them. Choose nobody for it, or suspend them.`;
        continue;
      }
      if (!isKey(to)) {
        errors[`listing.${l.ListingKey}`] = `Choose who takes listing ${l.ListingId}. ${name} cannot work on it.`;
        continue;
      }
      if (!fit.has(to)) fit.set(to, await canActOn(tx, to, at.OsmlsBrokerageKey));
      if (!fit.get(to)) errors[`listing.${l.ListingKey}`] = `Listing ${l.ListingId}: choose an agent who will be active with this brokerage once the office is closed, not one being suspended here.`;
    }
    if (Object.keys(errors).length > 0) throw new ListingError("Check what is marked in red. Nothing was saved.", errors);
    for (const l of touched) {
      if (agentCan.get(l.ListAgentKey)) {
        // Its agent stays. Serviced from this office, it follows them to theirs; serviced from another, it is as it should be.
        if (l.ListOfficeKey !== at.OfficeKey) continue;
        await giveListingIn(tx, by, l, l.ListAgentKey, why);
        out.followed++;
      } else {
        await giveListingIn(tx, by, l, plan.listingsTo[l.ListingKey] as string, why);
        out.given++;
      }
    }

    // 3. The office's own positions, and the office.
    await endPositionsForOffice(tx, by, at.OfficeKey, `${at.OfficeName} closed. ${why}`);
    await deactivateIn(tx, by, at, why);
    await stillWhole(tx, at, touched);
    return out;
  });
}

/**
 * Before it is committed: nobody active is in the closed office, no open
 * listing is serviced from it, and every listing the closing touched has an
 * agent who can work on it. If any of that is not so, the whole closing is
 * undone: it is a fault in this file, and nothing half-done is kept.
 */
async function stillWhole(tx: Tx, at: Office, touched: readonly Property[]): Promise<void> {
  const fault = (what: string) => new Error(`Closing ${at.OfficeName} would have left ${what}. Nothing was saved.`);
  if ((await peopleIn(tx, at.OfficeKey)).length > 0) throw fault("someone active in a closed office");
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(property).where(and(eq(property.ListOfficeKey, at.OfficeKey), inArray(property.StandardStatus, OPEN)));
  if (n > 0) throw fault("an open listing serviced from a closed office");
  for (const l of touched) {
    const [now] = await tx.select().from(property).where(eq(property.ListingKey, l.ListingKey));
    if (now.OsmlsBrokerageKey !== l.OsmlsBrokerageKey) throw fault("a listing with another brokerage");
    if (!(await canActOn(tx, now.ListAgentKey, now.OsmlsBrokerageKey))) throw fault(`listing ${l.ListingId} with no agent able to work on it`);
  }
}
