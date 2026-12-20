import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, type Tx } from "../db";
import { brokerage, historyTransactional, listingAgreement, media, member, office, property, type Member, type Property } from "../db/schema";
import { authorityOver, isActive, isStaff, managesListing, type Viewer } from "./access";
import { withBrokerage } from "./brokerage";
import { ListingError, actingNow, isKey, lockListing, type Actor } from "./listings";
import { STANDARD_STATUSES, type StandardStatus } from "./lookups";
import { isTerminal } from "./rules/status";

/*
 * A listing changing hands. There are two ways, and they are different things.
 *
 * Reassigning keeps the listing with the brokerage that holds it and gives it
 * to another of that brokerage's agents. It is for whoever answers for the
 * listing there, a responsible broker or manager whose position reaches it,
 * and for MLS staff. It needs a reason.
 *
 * Transferring takes the listing to another brokerage. Only MLS staff do it,
 * on someone's word: it needs a reason and who authorized it, and both are
 * recorded. OSMLS does not decide whose word is enough; MLSs differ on that.
 *
 * Neither happens by itself. An agent moving, an office changing brokerage,
 * a position ending: none of them moves a listing. Each listing moved is in
 * its history, with who moved it, in what capacity, and why.
 */

const OPEN: readonly string[] = STANDARD_STATUSES.filter((s) => !isTerminal(s));
const notFound = () => new ListingError("Not found.");
const refuse = (message: string, field: string): never => {
  throw new ListingError(message, { [field]: message });
};

function checkedText(given: unknown, field: string, missing: string): string {
  const text = typeof given === "string" ? given.trim() : "";
  if (!text) refuse(missing, field);
  if (text.length > 500) refuse("Keep it to 500 characters.", field);
  return text;
}

type Destination = { agent: Member; office: typeof office.$inferSelect; firm: typeof brokerage.$inferSelect };

/** The agent a listing is being given to: an active agent, in an active office. Their row is held so that they cannot be suspended or moved meanwhile. */
async function destination(tx: Tx, memberKey: unknown, field = "toAgent"): Promise<Destination> {
  // Named by member ID on the transfer form, and by choice from a list everywhere else: what is wrong is said at whichever was used.
  const [agent] = typeof memberKey === "string" && isKey(memberKey) ? await tx.select().from(member).where(eq(member.MemberKey, memberKey)).for("share") : [];
  if (!agent) return refuse("Choose an agent.", field);
  if (agent.OsmlsRole !== "agent") refuse(`${agent.MemberFullName} is not an agent, and cannot be a listing's agent.`, field);
  if (agent.MemberStatus !== "Active") refuse(`${agent.MemberFullName} is suspended.`, field);
  const [at] = agent.OfficeKey ? await tx.select().from(office).where(eq(office.OfficeKey, agent.OfficeKey)).for("share") : [];
  if (!at) return refuse(`${agent.MemberFullName} has no office.`, field);
  const [firm] = await tx.select().from(brokerage).where(eq(brokerage.BrokerageKey, at.OsmlsBrokerageKey));
  return { agent, office: at, firm };
}

const named = (m: Pick<Member, "MemberFullName" | "MemberMlsId">) => `${m.MemberFullName} (${m.MemberMlsId})`;
const officeNamed = (o: { OfficeName: string; OfficeMlsId: string }) => `${o.OfficeName} (${o.OfficeMlsId})`;
/** A brokerage by name and by its own key: two may share a name, and the record must say which two were meant. */
export const brokerageNamed = (b: { BrokerageName: string; BrokerageKey: string }) => `${b.BrokerageName} (brokerage ${b.BrokerageKey})`;

/** Writes who and where a listing was, and now is, into its history: one row for each of the three that changed. */
async function record(
  tx: Tx,
  actor: Actor,
  listing: Property,
  to: Destination,
  how: { ChangeType: "Reassigned" | "Transferred"; OsmlsStaffCorrection: boolean; OsmlsCorrectionReason: string; OsmlsCapacity: string | null; OsmlsAuthorizedBy: string | null },
): Promise<void> {
  const [wasAgent] = await tx.select().from(member).where(eq(member.MemberKey, listing.ListAgentKey));
  const [wasOffice] = await tx.select().from(office).where(eq(office.OfficeKey, listing.ListOfficeKey));
  const [wasFirm] = await tx.select().from(brokerage).where(eq(brokerage.BrokerageKey, listing.OsmlsBrokerageKey));
  const rows = [
    listing.OsmlsBrokerageKey !== to.firm.BrokerageKey && { FieldName: "OsmlsBrokerageKey", PreviousValue: brokerageNamed(wasFirm), NewValue: brokerageNamed(to.firm) },
    listing.ListOfficeKey !== to.office.OfficeKey && { FieldName: "ListOfficeKey", PreviousValue: officeNamed(wasOffice), NewValue: officeNamed(to.office) },
    listing.ListAgentKey !== to.agent.MemberKey && { FieldName: "ListAgentKey", PreviousValue: named(wasAgent), NewValue: named(to.agent) },
  ].filter((r) => r !== false);
  await tx.insert(historyTransactional).values(
    rows.map((r) => ({ ResourceRecordKey: listing.ListingKey, ResourceRecordID: listing.ListingId, ClassName: listing.PropertyType, ...r, ChangedByMemberKey: actor.MemberKey, ChangedByMemberID: actor.MemberMlsId, ...how })),
  );
  await tx
    .update(property)
    .set({ ListAgentKey: to.agent.MemberKey, ListOfficeKey: to.office.OfficeKey, OsmlsBrokerageKey: to.firm.BrokerageKey, ModificationTimestamp: new Date() })
    .where(eq(property.ListingKey, listing.ListingKey));
}

/**
 * Whether the actor may reassign this listing to that agent, and how it is
 * recorded. MLS staff may, as a correction. Otherwise a responsible broker or
 * manager whose position reaches the listing, and reaches the office it would
 * go to: a manager of one office does not put a listing into another's.
 */
function authorizeReassign(actor: Actor, listing: Property, to: Destination) {
  if (!OPEN.includes(listing.StandardStatus)) throw new ListingError(`A listing that is ${listing.StandardStatus} keeps the agent it had.`);
  if (to.firm.BrokerageKey !== listing.OsmlsBrokerageKey)
    refuse(`${to.agent.MemberFullName} is with ${to.firm.BrokerageName}, which does not hold this listing. Reassigning keeps a listing with its brokerage. Moving it to another is a transfer, which MLS staff make.`, "toAgent");
  if (to.agent.MemberKey === listing.ListAgentKey && to.office.OfficeKey === listing.ListOfficeKey) refuse(`${to.agent.MemberFullName} is already this listing's agent.`, "toAgent");
  if (isStaff(actor)) return { OsmlsStaffCorrection: true, OsmlsCapacity: null };
  if (!managesListing(actor, listing)) throw notFound();
  if (!managesListing(actor, { ListOfficeKey: to.office.OfficeKey, OsmlsBrokerageKey: listing.OsmlsBrokerageKey }))
    refuse(`Your position does not reach ${to.office.OfficeName}, where ${to.agent.MemberFullName} is. The responsible broker for the whole brokerage, or MLS staff, can reassign it there.`, "toAgent");
  return { OsmlsStaffCorrection: false, OsmlsCapacity: authorityOver(actor, listing) };
}

async function reassignIn(tx: Tx, actor: Actor, listing: Property, to: Destination, reason: string): Promise<void> {
  const how = authorizeReassign(actor, listing, to);
  await record(tx, actor, listing, to, { ChangeType: "Reassigned", OsmlsCorrectionReason: reason, OsmlsAuthorizedBy: null, ...how });
}

/**
 * Gives a listing to an agent of the brokerage that holds it, inside a change
 * already under way: the closing of an office (office-closing.ts), where
 * staff give listings to other agents, and where a listing follows its own
 * agent to the office they are moved to. The same checks and the same record
 * as a reassignment made by itself.
 */
export async function giveListingIn(tx: Tx, staff: Actor, listing: Property, toAgentKey: string, reason: string): Promise<void> {
  await reassignIn(tx, staff, listing, await destination(tx, toAgentKey), reason);
}

/**
 * Gives a listing to another agent of the brokerage that holds it, with a
 * reason. The listing is then serviced from that agent's office. Nothing else
 * about it changes: not its status, its dates, its agreement or its history.
 */
export async function reassignListing(actor: Actor | null, listingKey: unknown, toAgentKey: unknown, reason: unknown): Promise<void> {
  if (!isActive(actor) || typeof listingKey !== "string" || !isKey(listingKey)) throw notFound();
  const acting: Actor = actor;
  const why = checkedText(reason, "reason", "Give a reason.");
  await db.transaction(async (tx) => {
    const now = await actingNow(tx, acting, notFound);
    const listing = await lockListing(tx, listingKey).catch(() => Promise.reject(notFound()));
    // Asked before anything is said about the listing or the agent chosen: someone with no say over it learns nothing.
    if (!isStaff(now) && !managesListing(now, listing)) throw notFound();
    await reassignIn(tx, now, listing, await destination(tx, toAgentKey), why);
  });
}

export const MOVED_ON = "These listings have changed since you looked. They are shown as they are now: look again, and reassign what is still to be.";

/** Why nobody can work on a listing as its agent, or null where its agent can. Read through the write's own transaction. */
async function whyNoAgent(tx: Pick<typeof db, "select">, listing: Property): Promise<InNeed["why"] | null> {
  const [agent] = await tx.select().from(member).where(eq(member.MemberKey, listing.ListAgentKey));
  const [theirs] = agent.OfficeKey ? await tx.select().from(office).where(eq(office.OfficeKey, agent.OfficeKey)) : [];
  const [servicedFrom] = await tx.select().from(office).where(eq(office.OfficeKey, listing.ListOfficeKey));
  return cannotAct(listing, agent, theirs?.OsmlsBrokerageKey ?? null, servicedFrom.OsmlsBrokerageKey);
}
const cannotAct = (listing: Pick<Property, "OsmlsBrokerageKey">, agent: Pick<Member, "MemberStatus" | "OsmlsRole">, agentBrokerage: string | null, servicedBy: string): InNeed["why"] | null =>
  servicedBy !== listing.OsmlsBrokerageKey ? "office left" : agent.MemberStatus !== "Active" ? "suspended" : agent.OsmlsRole !== "agent" || agentBrokerage !== listing.OsmlsBrokerageKey ? "left" : null;

/**
 * Gives the listings named, all of one agent's who cannot work on them, to
 * another agent, in one go and with one reason: for an agent who has left, or
 * is suspended, or whose office has gone. All of them or none. Returns how
 * many were given.
 *
 * Only the listings named are given: they are the ones whoever is acting was
 * shown. If any of them is no longer as it was shown (no longer open, no
 * longer that agent's, no longer within the actor's reach, or its agent now
 * able to work on it again) nothing is given, and they are asked to look
 * again. A listing that has come to that agent since is not touched.
 */
export async function reassignAllOf(actor: Actor | null, fromAgentKey: unknown, listingKeys: unknown, toAgentKey: unknown, reason: unknown): Promise<number> {
  if (!isActive(actor) || typeof fromAgentKey !== "string" || !isKey(fromAgentKey)) throw notFound();
  const acting: Actor = actor;
  const keys = Array.isArray(listingKeys) ? [...new Set(listingKeys.filter((k): k is string => typeof k === "string" && isKey(k)))] : [];
  if (keys.length === 0) throw notFound();
  const why = checkedText(reason, "reason", "Give a reason.");
  return db.transaction(async (tx) => {
    const now = await actingNow(tx, acting, notFound);
    const listings = await tx.select().from(property).where(inArray(property.ListingKey, keys)).orderBy(asc(property.ListingKey)).for("update");
    // Asked before anything is said: someone with no say over any of them learns nothing.
    if (!isStaff(now) && !listings.some((l) => managesListing(now, l))) throw notFound();
    if (listings.length !== keys.length) throw new ListingError(MOVED_ON);
    for (const l of listings) {
      const asShown = OPEN.includes(l.StandardStatus) && l.ListAgentKey === fromAgentKey && (isStaff(now) || managesListing(now, l)) && (await whyNoAgent(tx, l)) != null;
      if (!asShown) throw new ListingError(MOVED_ON);
    }
    const to = await destination(tx, toAgentKey);
    for (const listing of listings) await reassignIn(tx, now, listing, to, why);
    return listings.length;
  });
}

/**
 * Takes a listing to another brokerage, as the listing of one of its agents.
 * MLS staff only. It needs a reason and who authorized it, and both are
 * recorded on the listing. The listing's documents, showing instructions and
 * the date its agreement ends go with it, and are then the new brokerage's to
 * see: staff are told so before they confirm, and correct what should not go.
 */
export async function transferListing(actor: Actor | null, listingKey: unknown, to: { agentKey: unknown; brokerageKey: unknown; asOf: unknown }, reason: unknown, authorizedBy: unknown): Promise<void> {
  if (!isStaff(actor) || typeof listingKey !== "string" || !isKey(listingKey)) throw notFound();
  const acting: Actor = actor!;
  const why = checkedText(reason, "reason", "Give a reason.");
  const onWhoseWord = checkedText(authorizedBy, "authorizedBy", "Say who authorized the transfer.");
  await db.transaction(async (tx) => {
    const now = await actingNow(tx, acting, notFound);
    if (!isStaff(now)) throw notFound();
    const listing = await lockListing(tx, listingKey).catch(() => Promise.reject(notFound()));
    // What was authorized was the transfer of the listing as staff were shown it: held by that brokerage, with those
    // documents and that date. Anything about it changed since, by anyone, and it is looked at again first.
    if (asReviewed(listing) !== to.asOf) throw new TransferMovedOn(`Listing ${listing.ListingId} has been changed since you looked at this transfer. Nothing was transferred. Look at the transfer again before making it.`);
    const dest = await destination(tx, to.agentKey);
    // What was authorized is a transfer to one brokerage. If the agent is no longer with the one staff were shown, it is not made.
    if (dest.firm.BrokerageKey !== to.brokerageKey) throw new TransferMovedOn(`${dest.agent.MemberFullName} is now with ${brokerageNamed(dest.firm)}, not the brokerage you were shown. Nothing was transferred. Look at the transfer again before making it.`);
    await transferIn(tx, now, listing, dest, why, onWhoseWord);
  });
}

/**
 * A listing as it stood when it was looked at. Every change to a listing, its photos, its documents, its agreement
 * and whose it is moves this on, so a review made before one of them does not stand for the listing after it.
 */
export const asReviewed = (listing: Pick<Property, "ModificationTimestamp">): string => listing.ModificationTimestamp.toISOString();

/** What was reviewed is no longer what would happen: the receiving brokerage has changed. The screen is shown again as things are now. */
export class TransferMovedOn extends ListingError {}

async function transferIn(tx: Tx, staff: Actor, listing: Property, to: Destination, reason: string, authorizedBy: string): Promise<void> {
  if (!OPEN.includes(listing.StandardStatus)) throw new ListingError(`A listing that is ${listing.StandardStatus} stays with the brokerage that held it.`);
  if (to.firm.BrokerageKey === listing.OsmlsBrokerageKey)
    refuse(`${to.agent.MemberFullName} is with ${to.firm.BrokerageName}, which already holds this listing. Giving it to another of its agents is reassigning.`, "toAgent");
  await record(tx, staff, listing, to, { ChangeType: "Transferred", OsmlsStaffCorrection: true, OsmlsCorrectionReason: reason, OsmlsCapacity: null, OsmlsAuthorizedBy: authorizedBy });
}

/**
 * Transfers chosen listings to the brokerage their office has gone to, which
 * must still be `toBrokerageKey`, the one staff were shown, each to the agent
 * it already names: for sellers who agreed to go with a branch
 * that was sold, or an office put right after being entered under the wrong
 * brokerage. MLS staff only, on recorded authorization, all of them or none.
 * A listing whose agent is not now an active agent of that brokerage is
 * refused: it is transferred by itself, to an agent staff choose.
 */
export async function transferWithOffice(actor: Actor | null, officeKey: unknown, toBrokerageKey: unknown, listingKeys: unknown, reason: unknown, authorizedBy: unknown): Promise<number> {
  if (!isStaff(actor) || typeof officeKey !== "string" || !isKey(officeKey)) throw notFound();
  const acting: Actor = actor!;
  // Each is named with the moment it was shown at ("key@time"), so that one changed since is not transferred on a review of what it was.
  const chosen = new Map<string, string>();
  for (const given of Array.isArray(listingKeys) ? listingKeys : []) {
    const [key, asOf] = typeof given === "string" ? given.split("@") : [];
    if (key && isKey(key)) chosen.set(key, asOf ?? "");
  }
  const keys = [...chosen.keys()].sort();
  if (keys.length === 0) refuse("Choose the listings to transfer.", "listings");
  const why = checkedText(reason, "reason", "Give a reason.");
  const onWhoseWord = checkedText(authorizedBy, "authorizedBy", "Say who authorized the transfer.");
  return db.transaction(async (tx) => {
    const now = await actingNow(tx, acting, notFound);
    if (!isStaff(now)) throw notFound();
    const [at] = await tx.select().from(office).where(eq(office.OfficeKey, officeKey)).for("share");
    if (!at) throw notFound();
    // The sellers and brokers agreed to one brokerage. If the office has since gone to another, nothing is transferred on that word.
    if (at.OsmlsBrokerageKey !== toBrokerageKey) throw new TransferMovedOn(`${at.OfficeName} is no longer with the brokerage you were shown. Nothing was transferred. Look at the page again before transferring anything.`);
    const listings = await tx.select().from(property).where(inArray(property.ListingKey, keys)).orderBy(asc(property.ListingKey)).for("update");
    if (listings.length !== keys.length) throw notFound();
    for (const listing of listings) {
      if (asReviewed(listing) !== chosen.get(listing.ListingKey)) throw new TransferMovedOn(`Listing ${listing.ListingId} has been changed since you looked. Nothing was transferred. Look at the page again before transferring anything.`);
      if (listing.ListOfficeKey !== at.OfficeKey) throw new ListingError(`Listing ${listing.ListingId} is not serviced from ${at.OfficeName}.`);
      const to = await destination(tx, listing.ListAgentKey, "listings").catch((err) => {
        throw err instanceof ListingError ? new ListingError(`Listing ${listing.ListingId}: ${err.message} Transfer it by itself, to an agent you choose.`) : err;
      });
      if (listing.OsmlsBrokerageKey === at.OsmlsBrokerageKey) throw new ListingError(`Listing ${listing.ListingId} is already held by the brokerage this office is in.`);
      if (to.office.OsmlsBrokerageKey !== at.OsmlsBrokerageKey)
        throw new ListingError(`Listing ${listing.ListingId}: its agent, ${to.agent.MemberFullName}, is not with the brokerage this office is now in. Transfer it by itself, to an agent you choose.`);
      await transferIn(tx, now, listing, to, why, onWhoseWord);
    }
    return listings.length;
  });
}

/** The member a member ID names, for MLS staff naming the agent a listing is transferred to. Nothing is said to anyone else. */
export async function agentKeyByMemberId(actor: Viewer, memberId: unknown): Promise<string> {
  if (!isStaff(actor)) throw notFound();
  const id = typeof memberId === "string" ? memberId.trim() : "";
  const [found] = id ? await db.select({ MemberKey: member.MemberKey }).from(member).where(eq(member.MemberMlsId, id)) : [];
  if (!found) return refuse(id ? `There is no member with the ID ${id}.` : "Enter the member ID of the agent it goes to.", "toAgentId");
  return found.MemberKey;
}

// ---- What a broker, and staff, are shown ----

/** Whether a member is a responsible broker or manager anywhere in their own brokerage, in effect now. */
export const holdsManagingPosition = (who: Viewer): boolean =>
  isActive(who) && who.OsmlsRole === "agent" && who.OsmlsBrokerageKey != null && (who.OsmlsPositions ?? []).some((p) => p.Position !== "Administrator" && p.BrokerageKey === who.OsmlsBrokerageKey);

export type InNeed = {
  ListingKey: string;
  ListingId: string;
  UnparsedAddress: string;
  StandardStatus: string;
  /** What says whose it is, for asking who it may be given to. */
  whose: Pick<Property, "ListAgentKey" | "ListOfficeKey" | "OsmlsBrokerageKey" | "StandardStatus">;
  agentKey: string;
  agentName: string;
  officeName: string;
  /** Why nobody can work on it as its agent. */
  why: "suspended" | "left" | "office left";
  /** The date its agreement ends, for those shown it. */
  ExpirationDate: string | null;
};

/**
 * The open listings a member answers for, as responsible broker or manager,
 * whose agent cannot act: suspended, gone to another brokerage, or in an
 * office that has itself gone to another. Null for anyone who holds no such
 * position: the page does not exist for them. Each listing is one the viewer
 * may reassign.
 */
export async function listingsNeedingAnAgent(viewer: Viewer): Promise<InNeed[] | null> {
  const who = await withBrokerage(db, viewer);
  if (!isActive(who) || who.OsmlsBrokerageKey == null) return null;
  if (!holdsManagingPosition(who)) return null;
  const rows = await db
    .select({ listing: property, agent: member, agentOffice: office, servicedFrom: sql<string>`(select o."OfficeName" from "Office" o where o."OfficeKey" = ${property.ListOfficeKey})`, servicedBy: sql<string>`(select o."OsmlsBrokerageKey" from "Office" o where o."OfficeKey" = ${property.ListOfficeKey})`, ExpirationDate: listingAgreement.ExpirationDate })
    .from(property)
    .innerJoin(member, eq(member.MemberKey, property.ListAgentKey))
    .leftJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .leftJoin(listingAgreement, eq(listingAgreement.ListingKey, property.ListingKey))
    .where(and(eq(property.OsmlsBrokerageKey, who.OsmlsBrokerageKey), inArray(property.StandardStatus, OPEN as string[])))
    .orderBy(asc(member.MemberLastName), asc(property.ListingId));
  const out: InNeed[] = [];
  for (const r of rows) {
    // A position for the whole brokerage reaches a listing wherever it is serviced from. One for an office reaches that office's.
    if (!managesListing(who, r.listing)) continue;
    const why = cannotAct(r.listing, r.agent, r.agentOffice?.OsmlsBrokerageKey ?? null, r.servicedBy);
    if (!why) continue;
    out.push({
      ListingKey: r.listing.ListingKey, ListingId: r.listing.ListingId, UnparsedAddress: r.listing.UnparsedAddress, StandardStatus: r.listing.StandardStatus as StandardStatus,
      whose: { ListAgentKey: r.listing.ListAgentKey, ListOfficeKey: r.listing.ListOfficeKey, OsmlsBrokerageKey: r.listing.OsmlsBrokerageKey, StandardStatus: r.listing.StandardStatus },
      agentKey: r.agent.MemberKey, agentName: r.agent.MemberFullName, officeName: r.servicedFrom, why, ExpirationDate: r.ExpirationDate,
    });
  }
  return out;
}

/**
 * The agents a listing may be reassigned to by this viewer: active agents of
 * the brokerage that holds it, in offices the viewer's position reaches, or
 * all of them for MLS staff. Null for anyone who may not reassign it.
 */
export async function agentsToReassignTo(viewer: Viewer, listing: Pick<Property, "ListAgentKey" | "ListOfficeKey" | "OsmlsBrokerageKey" | "StandardStatus">) {
  const who = await withBrokerage(db, viewer);
  if (!OPEN.includes(listing.StandardStatus) || (!isStaff(who) && !managesListing(who, listing))) return null;
  const rows = await db
    .select({ MemberKey: member.MemberKey, MemberFullName: member.MemberFullName, MemberMlsId: member.MemberMlsId, OfficeKey: office.OfficeKey, officeName: office.OfficeName })
    .from(member)
    .innerJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(and(eq(office.OsmlsBrokerageKey, listing.OsmlsBrokerageKey), eq(member.OsmlsRole, "agent"), eq(member.MemberStatus, "Active")))
    .orderBy(asc(member.MemberLastName), asc(member.MemberFirstName));
  return rows.filter(
    (r) =>
      !(r.MemberKey === listing.ListAgentKey && r.OfficeKey === listing.ListOfficeKey) &&
      (isStaff(who) || managesListing(who, { ListOfficeKey: r.OfficeKey, OsmlsBrokerageKey: listing.OsmlsBrokerageKey })),
  );
}

/** A brokerage's name, to say on a screen which one holds a listing. */
export const brokerageName = async (key: string): Promise<string | null> =>
  (await db.select({ name: brokerage.BrokerageName }).from(brokerage).where(eq(brokerage.BrokerageKey, key)))[0]?.name ?? null;

export type TransferReview = {
  listing: Pick<Property, "ListingKey" | "ListingId" | "UnparsedAddress" | "StandardStatus">;
  from: { name: string; agent: string; office: string };
  /** What the transfer is then held to: that agent, at that brokerage, of the listing as it stood at `asOf`. */
  to: { agentKey: string; agent: string; office: string; brokerageKey: string; brokerage: string; asOf: string };
  /** What goes with the listing and will be seen by the receiving brokerage. */
  documents: number;
  expirationDate: string | null;
};

/**
 * What a transfer would do, for MLS staff to look at before they make it:
 * which brokerage the listing would go to, and what goes with it. The
 * receiving brokerage shown here is carried into the transfer, which is
 * refused if it is no longer the one. Throws what is wrong with the choice;
 * null for anyone who is not staff, or no such listing.
 */
export async function reviewTransfer(actor: Viewer, listingKey: unknown, memberId: unknown): Promise<TransferReview | null> {
  if (!isStaff(actor) || typeof listingKey !== "string" || !isKey(listingKey)) return null;
  const agentKey = await agentKeyByMemberId(actor, memberId);
  // One snapshot: the listing, whose it is, and what goes with it are read as they stood at one moment.
  return db.transaction(async (tx) => {
    const [listing] = await tx.select().from(property).where(eq(property.ListingKey, listingKey));
    if (!listing) return null;
    const to = await destination(tx, agentKey, "toAgentId");
    if (!OPEN.includes(listing.StandardStatus)) throw new ListingError(`A listing that is ${listing.StandardStatus} stays with the brokerage that held it.`);
    if (to.firm.BrokerageKey === listing.OsmlsBrokerageKey)
      refuse(`${to.agent.MemberFullName} is with ${to.firm.BrokerageName}, which already holds this listing. Giving it to another of its agents is reassigning.`, "toAgentId");
    const [wasAgent] = await tx.select().from(member).where(eq(member.MemberKey, listing.ListAgentKey));
    const [wasOffice] = await tx.select().from(office).where(eq(office.OfficeKey, listing.ListOfficeKey));
    const [wasFirm] = await tx.select().from(brokerage).where(eq(brokerage.BrokerageKey, listing.OsmlsBrokerageKey));
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(media).where(and(eq(media.ResourceRecordKey, listing.ListingKey), eq(media.MediaCategory, "Document")));
    const [agreement] = await tx.select().from(listingAgreement).where(eq(listingAgreement.ListingKey, listing.ListingKey));
    return {
      listing,
      from: { name: brokerageNamed(wasFirm), agent: named(wasAgent), office: officeNamed(wasOffice) },
      to: { agentKey: to.agent.MemberKey, agent: named(to.agent), office: officeNamed(to.office), brokerageKey: to.firm.BrokerageKey, brokerage: brokerageNamed(to.firm), asOf: asReviewed(listing) },
      documents: n,
      expirationDate: agreement?.ExpirationDate ?? null,
    };
  }, { isolationLevel: "repeatable read" });
}
