import type { Member, Property } from "../db/schema";
import { MAY_HOLD, POSITIONS, ROLES, type Capability, type DocumentPermission, type Position } from "./lookups";
import { SHOWING_OPEN_TO_MEMBERS_STATUSES } from "./rules/status";

/*
 * Who may read restricted listing content. These two functions are the only
 * place the rules are written; every screen and route asks them.
 *
 * Each rule names who is allowed. Anyone it does not name is refused.
 */

export type Viewer =
  | (Pick<Member, "MemberKey" | "OfficeKey" | "OsmlsRole" | "MemberStatus"> & Partial<Pick<Member, "OsmlsCapabilities">> & InBrokerage & WithPositions & WithAssisting)
  | null;

/**
 * An agent a member assists now: who, in which brokerage, and whether that
 * agent can at this moment act as a listing agent there (active, an agent, and
 * still with that brokerage).
 */
export type AssistsNow = { AgentKey: string; AgentMlsId: string; BrokerageKey: string; agentCanAct: boolean };

/**
 * The agents the member assists, as found when the member was loaded
 * (brokerage.ts). Where they were not loaded, the member assists no one.
 */
export type WithAssisting = { OsmlsAssists?: readonly AssistsNow[] };

/** A position a member holds now: which, in which brokerage, and for which office (null for the whole brokerage). */
export type HeldNow = { Position: string; BrokerageKey: string; OfficeKey: string | null };

/**
 * The positions the member holds now, as found when the member was loaded
 * (brokerage.ts). Where they were not loaded, the member has no authority from
 * any: less, never more.
 */
export type WithPositions = { OsmlsPositions?: readonly HeldNow[] };

/**
 * The brokerage of the office the member is in, as found when the member was
 * loaded (brokerage.ts). Null for a member with no office. Where it was not
 * loaded at all, nothing that depends on a brokerage is allowed: less, never
 * more.
 */
export type InBrokerage = { OsmlsBrokerageKey?: string | null };
export type ListingSide = Pick<Property, "ListAgentKey" | "ListOfficeKey" | "OsmlsBrokerageKey" | "StandardStatus">;

/** An inactive (suspended) account can do nothing, whatever its role. */
export const isActive = (viewer: Viewer): viewer is NonNullable<Viewer> =>
  viewer != null && viewer.MemberStatus === "Active";

/** MLS staff: an active account that affirmatively holds the staff role. */
export const isStaff = (viewer: Viewer): boolean => isActive(viewer) && viewer.OsmlsRole === "staff";

/**
 * Administration is divided into capabilities, each held by individual staff
 * accounts. A capability counts only on an active staff account: recorded on an
 * agent or a suspended account it allows nothing. Capabilities do not change
 * what staff may do to listings and documents, which every active staff account
 * may (isStaff).
 */
export const can = (viewer: Viewer, capability: Capability): boolean =>
  isStaff(viewer) && (viewer?.OsmlsCapabilities ?? []).includes(capability);

/**
 * The capability needed to act on a member: "staff" for a staff account,
 * "members" for an agent. So someone who manages members cannot take over, or
 * make, a staff account.
 */
export const capabilityOver = (target: Pick<Member, "OsmlsRole">): Capability =>
  target.OsmlsRole === "staff" ? "staff" : "members";

/** The Members screens are for whoever manages agents or manages staff. */
export const canSeeMembers = (viewer: Viewer): boolean => can(viewer, "members") || can(viewer, "staff");

/**
 * Whether a member is with the brokerage that holds a listing. The listing
 * names that brokerage itself (Property.OsmlsBrokerageKey): it does not follow
 * the office the listing is serviced from, or how offices are grouped. So an
 * agent who has left for another brokerage is not, though the listing still
 * names them; nor is anyone in an office that has itself gone to another
 * brokerage, though the listing still names that office.
 */
export const isWithListingBrokerage = (member: InBrokerage, listing: Pick<Property, "OsmlsBrokerageKey">): boolean =>
  member.OsmlsBrokerageKey != null && member.OsmlsBrokerageKey === listing.OsmlsBrokerageKey;

/**
 * What a viewer may see of listings filed for their brokerage alone: every one
 * (MLS staff), those of one brokerage (an active member, their own), or none.
 * Every other listing is seen by every member, as its status allows.
 *
 * Worked out once from the viewer, then asked of each listing: as a test here,
 * and as a condition in a query (seenBy, in listings.ts). There is no other
 * rule. Someone whose brokerage is not known sees none: less, never more.
 */
export type Sight = { everything: true } | { everything: false; brokerageKey: string | null };

export const sightOf = (viewer: (Pick<Member, "MemberStatus" | "OsmlsRole"> & InBrokerage) | null | undefined): Sight =>
  viewer != null && viewer.MemberStatus === "Active" && viewer.OsmlsRole === "staff"
    ? { everything: true }
    : { everything: false, brokerageKey: viewer != null && viewer.MemberStatus === "Active" ? (viewer.OsmlsBrokerageKey ?? null) : null };

/** MLS staff, and anything OSMLS does for itself. */
export const EVERYTHING: Sight = { everything: true };
/** Someone who is not a member at all: whoever holds a client link. */
export const NO_ONE: Sight = { everything: false, brokerageKey: null };

export const BROKERAGE_ONLY = "Listing brokerage only";

/** Whether a listing is there at all for someone with this sight. */
export const seesListing = (sight: Sight, listing: Pick<Property, "OsmlsSeenBy" | "OsmlsBrokerageKey">): boolean =>
  listing.OsmlsSeenBy !== BROKERAGE_ONLY || sight.everything || (sight.brokerageKey != null && sight.brokerageKey === listing.OsmlsBrokerageKey);

/**
 * The listing agent, while still with the brokerage that holds the listing.
 * This is the one meaning of "the listing agent" for what may be read or
 * changed: an agent who has left the brokerage, or is suspended, has none of it.
 */
export const isListingAgent = (viewer: Viewer, listing: Pick<Property, "ListAgentKey" | "OsmlsBrokerageKey">): boolean =>
  isActive(viewer) && viewer.OsmlsRole === "agent" && viewer.MemberKey === listing.ListAgentKey && isWithListingBrokerage(viewer, listing);

/**
 * The authority a member has over a listing from a position they hold, as the
 * highest such position, or null. A position reaches a listing when:
 *
 * - its holder is active, and of a kind that may hold it;
 * - its holder is still with the brokerage the position is in;
 * - that brokerage is the one that holds the listing; and
 * - it is held for the whole brokerage, or for the office the listing is
 *   serviced from.
 *
 * So it ends with the position, with a suspension, and with either the member
 * or the listing's office leaving the brokerage, at once and with nothing to
 * clear. A responsible broker and a manager may do the same things. An
 * administrator may work on the listing as its agent can, and is not shown
 * when its agreement ends.
 */
export function authorityOver(viewer: Viewer, listing: Pick<Property, "ListOfficeKey" | "OsmlsBrokerageKey">): Position | null {
  if (!isActive(viewer) || viewer.OsmlsBrokerageKey == null) return null;
  const reaching = (viewer.OsmlsPositions ?? []).filter(
    (p) =>
      (MAY_HOLD[p.Position as Position] ?? []).includes(viewer.OsmlsRole) &&
      p.BrokerageKey === viewer.OsmlsBrokerageKey &&
      p.BrokerageKey === listing.OsmlsBrokerageKey &&
      (p.OfficeKey == null || p.OfficeKey === listing.ListOfficeKey),
  );
  return POSITIONS.find((held) => reaching.some((p) => p.Position === held)) ?? null;
}

/** The responsible broker, or a manager, with reach over the listing: those who answer for it, or act for whoever does. */
export const managesListing = (viewer: Viewer, listing: Pick<Property, "ListOfficeKey" | "OsmlsBrokerageKey">): boolean => {
  const held = authorityOver(viewer, listing);
  return held === "Responsible Broker" || held === "Manager";
};

/**
 * The agent a member is acting for on this listing, as their assistant, or
 * null. An assistant has the listings that agent is the listing agent of, and
 * nothing else:
 *
 * - the listing names that agent, and the agent can act on it themself: active,
 *   an agent, and with the brokerage that holds it. An assistant never has more
 *   than the agent has, so when the agent has left or is suspended, neither has
 *   anything;
 * - the assistant is active, an agent or brokerage staff, and with that same
 *   brokerage.
 *
 * Nothing here looks at what the agent holds. If the agent is made a manager or
 * the responsible broker, their assistant still has that one person's own
 * listings: authority over an office's listings comes only from a position, in
 * the holder's own name (authorityOver, which reads the viewer's positions and
 * no one else's). And nothing is passed along: this reads who the viewer
 * assists, never who those people assist in turn.
 */
export function assistsWith(viewer: Viewer, listing: Pick<Property, "ListAgentKey" | "OsmlsBrokerageKey">): AssistsNow | null {
  if (!isActive(viewer) || viewer.OsmlsBrokerageKey == null) return null;
  if (viewer.OsmlsRole !== "agent" && viewer.OsmlsRole !== "brokerage") return null;
  return (
    (viewer.OsmlsAssists ?? []).find(
      (a) => a.AgentKey === listing.ListAgentKey && a.agentCanAct && a.BrokerageKey === listing.OsmlsBrokerageKey && a.BrokerageKey === viewer.OsmlsBrokerageKey,
    ) ?? null
  );
}

/** The listing's agent, or their assistant: those who have it as the agent's own. */
export const hasAsAgent = (viewer: Viewer, listing: Pick<Property, "ListAgentKey" | "OsmlsBrokerageKey">): boolean =>
  isListingAgent(viewer, listing) || assistsWith(viewer, listing) != null;

/** May change the listing as its agent can: its agent, their assistant, or anyone with authority over it. MLS staff correct it, which is asked separately. */
export const worksOnListing = (viewer: Viewer, listing: Pick<Property, "ListAgentKey" | "ListOfficeKey" | "OsmlsBrokerageKey">): boolean =>
  hasAsAgent(viewer, listing) || authorityOver(viewer, listing) != null;

/**
 * An agent in the one office named on the listing (not the whole brokerage),
 * while that office is still with the brokerage that holds the listing. An
 * office that has gone to another brokerage keeps none of what it could see.
 */
const isInListingOffice = (viewer: Viewer, listing: ListingSide): boolean =>
  isActive(viewer) &&
  viewer.OsmlsRole === "agent" &&
  viewer.OfficeKey != null &&
  viewer.OfficeKey === listing.ListOfficeKey &&
  isWithListingBrokerage(viewer, listing);

/** The people a listing belongs to: its listing agent and their assistant, agents in its listing office, and anyone with authority over it. */
export const isListingSide = (viewer: Viewer, listing: ListingSide): boolean =>
  worksOnListing(viewer, listing) || isInListingOffice(viewer, listing);

const isAgent = (viewer: Viewer): boolean => isActive(viewer) && viewer.OsmlsRole === "agent";

/*
 * Saved work belongs to the member who made it. No one else may read or change
 * it: not a colleague in the same office, and not MLS staff. Staff have saved
 * work of their own on the same terms.
 */
const ownsSavedWork = (viewer: Viewer, ownerMemberKey: string): boolean =>
  isActive(viewer) && viewer.MemberKey === ownerMemberKey;

export const canUseSavedSearch = (viewer: Viewer, savedSearch: { MemberKey: string }): boolean =>
  ownsSavedWork(viewer, savedSearch.MemberKey);

export const canUseCollection = (viewer: Viewer, collection: { MemberKey: string }): boolean =>
  ownsSavedWork(viewer, collection.MemberKey);

export function canViewDocument(
  viewer: Viewer,
  listing: ListingSide,
  permission: DocumentPermission | string | null,
): boolean {
  if (isStaff(viewer)) return true;
  switch (permission) {
    case "Private":
      // "All MLS members": every active member, of any of the kinds there are. Whoever may put a document here
      // can still read it. An account of a kind OSMLS does not know is admitted to nothing.
      return isActive(viewer) && (ROLES as readonly string[]).includes(viewer.OsmlsRole);
    case "Office Only":
      return isListingSide(viewer, listing);
    case "Agent Only":
      // Whoever may work on the listing's documents is shown them.
      return worksOnListing(viewer, listing);
    default:
      // An unknown or missing permission admits no one but staff.
      return false;
  }
}

/**
 * The date a listing's agreement ends is confidential: for the listing agent,
 * while still with the brokerage that holds the listing; the responsible
 * broker and managers with reach over it; and MLS staff. Not for colleagues in
 * the same office, not for an administrator, and not for the agent's
 * assistant: an assistant works on the agent's listings without it. Someone
 * who assists and also holds a managing position of their own is shown it by
 * that position.
 */
export const canViewExpiration = (viewer: Viewer, listing: Pick<Property, "ListAgentKey" | "ListOfficeKey" | "OsmlsBrokerageKey">): boolean =>
  isStaff(viewer) || isListingAgent(viewer, listing) || managesListing(viewer, listing);

export function canViewShowing(viewer: Viewer, listing: ListingSide): boolean {
  if (isStaff(viewer)) return true;
  if (isListingSide(viewer, listing)) return true;
  return (
    isAgent(viewer) &&
    (SHOWING_OPEN_TO_MEMBERS_STATUSES as readonly string[]).includes(listing.StandardStatus)
  );
}
