import type { StandardStatus } from "../lookups";

/*
 * Operating rules for listing status. Who may make each change of status is a
 * setting the MLS keeps (status-changes.ts); what is here is what that setting
 * says as shipped, and the parts that are not a setting.
 */

/** Statuses a listing agent may choose when entering a new listing. */
export const INITIAL_STATUSES: readonly StandardStatus[] = ["Coming Soon", "Active"];

/**
 * The status changes a listing agent may make as OSMLS is shipped: the first version of the setting says exactly
 * this. Nothing asks this table what is allowed now. MLS staff corrections are not limited by it or by the setting.
 */
export const STATUS_TRANSITIONS: Record<StandardStatus, readonly StandardStatus[]> = {
  "Coming Soon": ["Active", "Withdrawn", "Canceled"],
  Active: ["Active Under Contract", "Pending", "Hold", "Withdrawn", "Canceled", "Expired"],
  "Active Under Contract": ["Active", "Pending", "Withdrawn", "Canceled"],
  Pending: ["Active", "Closed", "Withdrawn", "Canceled"],
  Hold: ["Active", "Withdrawn", "Canceled", "Expired"],
  Withdrawn: ["Active", "Canceled", "Expired"],
  Closed: [],
  Canceled: [],
  Expired: [],
};

/** Where a listing ends. This is not a setting. */
const TERMINAL: readonly StandardStatus[] = ["Closed", "Canceled", "Expired"];

/** A listing in a terminal status can only be changed by an MLS staff correction. */
export function isTerminal(status: StandardStatus): boolean {
  return TERMINAL.includes(status);
}

/**
 * Who may make a change of status:
 * - Agent: the listing agent, and anyone with a position that reaches the listing;
 * - Office: only a responsible broker or manager whose position reaches it;
 * - Staff: only MLS staff, as a correction with a reason.
 */
export const STATUS_CHANGE_LEVELS = ["Agent", "Office", "Staff"] as const;
export type StatusChangeLevel = (typeof STATUS_CHANGE_LEVELS)[number];

/** The setting: for a status a listing is in, and one it might go to, who may make the change. A change not named is for staff. */
export type StatusChangeRules = Partial<Record<StandardStatus, Partial<Record<StandardStatus, StatusChangeLevel>>>>;

/** The statuses a listing can be moved out of by its own side, and so the ones the setting has a say in. */
export const CHANGEABLE_FROM: readonly StandardStatus[] = (Object.keys(STATUS_TRANSITIONS) as StandardStatus[]).filter((s) => !isTerminal(s));
/** Every status a listing in `from` might be moved to. */
export const changesFrom = (from: StandardStatus): StandardStatus[] => (Object.keys(STATUS_TRANSITIONS) as StandardStatus[]).filter((to) => to !== from);

/** The setting as shipped: what the table above says, each change for the agent. */
export const DEFAULT_STATUS_CHANGE_RULES: StatusChangeRules = Object.fromEntries(
  CHANGEABLE_FROM.map((from) => [from, Object.fromEntries(STATUS_TRANSITIONS[from].map((to) => [to, "Agent"]))]),
);

/** Who may move a listing from one status to another. Out of a terminal status, and for anything the setting does not name, MLS staff alone. */
export function whoMayChange(rules: StatusChangeRules, from: StandardStatus, to: StandardStatus): StatusChangeLevel {
  if (isTerminal(from)) return "Staff";
  const level = rules[from]?.[to];
  return level === "Agent" || level === "Office" ? level : "Staff";
}

/** The statuses someone may move a listing to: `manages` for a responsible broker or manager with reach, otherwise as its agent may. */
export const statusesOpenTo = (rules: StatusChangeRules, from: StandardStatus, manages: boolean): StandardStatus[] =>
  changesFrom(from).filter((to) => {
    const level = whoMayChange(rules, from, to);
    return level === "Agent" || (level === "Office" && manages);
  });

/**
 * The statuses in which any active member may read a listing's showing
 * instructions. In every other status, including any added later, only the
 * listing agent, the listing office, and MLS staff may.
 */
export const SHOWING_OPEN_TO_MEMBERS_STATUSES: readonly StandardStatus[] = [
  "Coming Soon",
  "Active",
  "Active Under Contract",
  "Pending",
  "Hold",
  "Withdrawn",
];

const OFF_MARKET_BUT_OPEN: readonly StandardStatus[] = [
  "Active Under Contract",
  "Pending",
  "Hold",
  "Withdrawn",
];

/** The Data Dictionary ChangeType recorded in history for a status change. */
export function changeTypeForStatus(from: StandardStatus, to: StandardStatus): string {
  if (to === "Active" && OFF_MARKET_BUT_OPEN.includes(from)) return "Back On Market";
  return to;
}
