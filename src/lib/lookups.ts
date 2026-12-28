// Lookup values use the display names from the RESO Data Dictionary 2.1.

export const STANDARD_STATUSES = [
  "Active",
  "Active Under Contract",
  "Canceled",
  "Closed",
  "Coming Soon",
  "Expired",
  "Hold",
  "Pending",
  "Withdrawn",
] as const;
export type StandardStatus = (typeof STANDARD_STATUSES)[number];

/**
 * Who represented the buyer in a sale. Asked when a listing is closed. A
 * listing closed before this was asked has none recorded.
 */
export const BUYER_REPRESENTATIONS = ["Agent of this MLS", "Agent outside this MLS", "No agent"] as const;
export type BuyerRepresentation = (typeof BUYER_REPRESENTATIONS)[number];

/**
 * Who a listing is seen by: the seller's instruction, apart from its status.
 * "Members only" keeps it from clients and the public. "Listing brokerage only"
 * keeps it from other members as well.
 */
export const SEEN_BY = ["Everyone", "Members only", "Listing brokerage only"] as const;
export type SeenBy = (typeof SEEN_BY)[number];
/** The choices offered at entry. */
export const SEEN_BY_OFFERED: readonly SeenBy[] = ["Everyone", "Members only"];

export const PROPERTY_TYPES = [
  "Residential",
  "Residential Lease",
  "Residential Income",
  "Land",
  "Farm",
  "Manufactured In Park",
  "Commercial Sale",
  "Commercial Lease",
  "Business Opportunity",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const MEMBER_STATUSES = ["Active", "Inactive"] as const;
export const OFFICE_STATUSES = ["Active", "Inactive"] as const;

export const MEDIA_CATEGORIES = ["Photo", "Document"] as const;

/*
 * Who may see a document. The stored values are Data Dictionary Media.Permission
 * values; the labels are what OSMLS shows. Ordered from most to least restrictive.
 */
export const DOCUMENT_PERMISSIONS = ["Agent Only", "Office Only", "Private"] as const;
export type DocumentPermission = (typeof DOCUMENT_PERMISSIONS)[number];
export const DOCUMENT_PERMISSION_LABELS: Record<DocumentPermission, string> = {
  // Each says who is shown the document. "Brokerage positions" are the responsible broker, managers and
  // administrators whose position reaches the listing (access.ts, authorityOver). The assistant is the listing
  // agent's (assistsWith). MLS staff see every document.
  "Agent Only": "Listing agent, their assistant, and brokerage positions",
  "Office Only": "Listing office, the agent's assistant, and brokerage positions",
  Private: "All MLS members",
};
/** A new document is as restricted as it can be until someone chooses otherwise. */
export const DEFAULT_DOCUMENT_PERMISSION: DocumentPermission = "Agent Only";

export const SHOWING_REQUIREMENTS = [
  "24 Hour Notice",
  "Appointment Only",
  "Call Listing Agent",
  "Call Listing Office",
  "Call Manager",
  "Call Owner",
  "Call Tenant",
  "Combination Lock Box",
  "Do Not Show",
  "Email Listing Agent",
  "Key In Office",
  "Lockbox",
  "No Lockbox",
  "No Sign",
  "Restricted Hours",
  "See Remarks",
  "Showing Service",
  "Text Listing Agent",
] as const;
export const SHOWING_CONTACT_TYPES = ["Agent", "Occupant", "Owner", "Property Manager"] as const;
export const LOCK_BOX_TYPES = [
  "Call Listing Office",
  "Call Seller Direct",
  "Combo",
  "None",
  "Other",
  "See Remarks",
  "SentriLock",
  "Supra",
] as const;

// What kind of member someone is. "Listing agent" is not a kind: it is the agent
// named in ListAgentKey on a given listing. Nor is "broker": that is a position
// someone holds (POSITIONS), and the kind does not change when the position does.
//
//   agent      Licensed to list and sell. In an office.
//   brokerage  Works for a brokerage and is not an agent: an administrator or an
//              assistant. In an office. Can never be a listing's agent, and can
//              do nothing with listings until given a position or made someone's
//              assistant.
//   staff      Works for the MLS. In no office.
export const ROLES = ["agent", "brokerage", "staff"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = { agent: "Agent", brokerage: "Brokerage staff", staff: "MLS staff" };
export const roleLabel = (role: string): string => ROLE_LABELS[role as Role] ?? role;
/** Whether a member of this kind belongs to an office. */
export const inAnOffice = (role: string): boolean => role === "agent" || role === "brokerage";

/**
 * Positions in a brokerage. A position is something a person holds, and is put
 * into and taken out of; who they are, and their record, does not change with
 * it. Each is held for one office or for the whole brokerage. Fixed: an MLS
 * does not make up its own.
 *
 *   Responsible Broker  Answers for the office, or for the whole brokerage. One
 *                       at a time for each. An agent.
 *   Manager             May do what the responsible broker may, without
 *                       answering for the office. An agent.
 *   Administrator       May work on the office's listings as its agents can. An
 *                       agent, or brokerage staff.
 */
export const POSITIONS = ["Responsible Broker", "Manager", "Administrator"] as const;
export type Position = (typeof POSITIONS)[number];

/**
 * What an MLS staff account may administer. Each is held by an individual
 * account, and only an active staff account's capabilities count for anything.
 * They divide administration; they do not change what staff may do to listings.
 */
export const CAPABILITIES = ["members", "offices", "settings", "compliance", "data", "imports", "staff"] as const;
export type Capability = (typeof CAPABILITIES)[number];
export const CAPABILITY_LABELS: Record<Capability, string> = {
  members: "Manage members",
  offices: "Manage offices",
  settings: "Manage settings",
  compliance: "Manage compliance",
  data: "Manage data access",
  imports: "Import listings",
  staff: "Manage staff",
};

/** Quote a list of values for use inside a SQL CHECK ... IN (...) clause. */
export function sqlList(values: readonly string[]): string {
  return values.map((v) => `'${v.replace(/'/g, "''")}'`).join(", ");
}

/** What a flag on a listing is about. */
export const FLAG_CATEGORIES = [
  "Incorrect information",
  "Photos",
  "Remarks",
  "Fair housing",
  "Status not updated",
  "Duplicate listing",
  "Market time or relisting link",
  "Other",
] as const;
export type FlagCategory = (typeof FLAG_CATEGORIES)[number];

/** A flag is open until compliance staff close it, one way or the other. Closed is final. */
export const FLAG_STATES = ["Open", "Resolved", "Dismissed"] as const;
export type FlagState = (typeof FLAG_STATES)[number];

/**
 * How the earlier listing a listing continues is chosen: by matching, or by
 * compliance staff saying there is none, or naming it.
 */
export const RELISTING_LINK_MODES = ["automatic", "none", "named"] as const;
export type RelistingLinkMode = (typeof RELISTING_LINK_MODES)[number];

/** Separates the chosen values of a multiple-choice field when it travels as one string. */
export const MULTI_VALUE_SEPARATOR = "|";

/** Which kinds of member may hold each position. The responsible broker and a manager are agents. */
export const MAY_HOLD: Record<Position, readonly string[]> = {
  "Responsible Broker": ["agent"],
  Manager: ["agent"],
  Administrator: ["agent", "brokerage"],
};
