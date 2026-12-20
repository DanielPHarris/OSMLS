import type { Property } from "../../db/schema";
import type { StandardStatus } from "../lookups";

/*
 * The client boundary: what may leave the MLS on a copy made for a client.
 *
 * This file is the one definition. Anything shown to a client (a printed client
 * copy today, a shared page later) is built by toClientListing and from nothing
 * else. A field that is not named here does not reach a client.
 *
 * These are OSMLS's starting choices, for an MLS to change here. They are
 * product defaults, not access rules and not a statement of any MLS's policy.
 */

/** Listings in any other status are left off client copies. */
export const CLIENT_COPY_STATUSES: readonly StandardStatus[] = ["Active", "Active Under Contract", "Pending", "Closed"];

export const isClientCopyStatus = (status: string): boolean =>
  (CLIENT_COPY_STATUSES as readonly string[]).includes(status);

/**
 * Whether the seller lets the listing reach anyone but members. One that does
 * not is, to a client, as if it did not exist: it is on no client copy, and it
 * is not counted among what a client copy says it left out. Only the member who
 * made the copy is told, apart from the copy.
 */
export const isOpenToClients = (listing: Pick<Property, "OsmlsSeenBy">): boolean => listing.OsmlsSeenBy === "Everyone";

/**
 * Whether a listing may be on a client copy at all: its seller has not kept it
 * from the public, and its status is one given to clients. This is the question
 * every client copy, link and export asks. A status alone is never enough.
 */
export const isClientCopyListing = (listing: Pick<Property, "StandardStatus" | "OsmlsSeenBy">): boolean =>
  isOpenToClients(listing) && isClientCopyStatus(listing.StandardStatus);

/** What the member who made a client copy is told of listings kept off it by their sellers. Never part of the copy. */
export const keptFromClientsNote = (n: number, copy: "client copy" | "client export" = "client copy"): string =>
  `${n} ${n === 1 ? "listing is" : "listings are"} not in this ${copy} because ${n === 1 ? "its seller has" : "their sellers have"} kept ${n === 1 ? "it" : "them"} from public display. This note is for you only: the ${copy} itself gives no sign of ${n === 1 ? "it" : "them"}.`;

/** Said to a member of a listing its seller has kept from the public, wherever a copy for a client is refused. */
export const KEPT_FROM_CLIENTS = "The seller has kept this listing from public display, so it cannot be shared with a client.";

/** Why a listing cannot be given to a client, as a member is told. Null where it can. */
export const clientCopyRefusal = (listing: Pick<Property, "StandardStatus" | "OsmlsSeenBy">): string | null =>
  !isOpenToClients(listing) ? KEPT_FROM_CLIENTS : !isClientCopyStatus(listing.StandardStatus) ? `A ${listing.StandardStatus} listing cannot be shared with a client.` : null;

/** A ZIP code without the four digits that can narrow it to one side of a street or one building. */
export const fiveDigitZip = (postalCode: string): string => postalCode.slice(0, 5);

/** The address a client is given where the seller has withheld the street address: the place, and no more. */
export const withheldAddress = (listing: Pick<Property, "City" | "StateOrProvince" | "PostalCode">): string =>
  `Address withheld, ${listing.City}, ${listing.StateOrProvince} ${fiveDigitZip(listing.PostalCode)}`;

/**
 * Listing fields copied as they are. Not here, among others: days on market and
 * OriginalListPrice (a default, see above), showing and lock box fields, parcel,
 * county, coordinates, local fields, timestamps, and every key.
 */
export const CLIENT_LISTING_FIELDS = [
  "ListingId",
  "StandardStatus",
  "PropertyType",
  "ListPrice",
  "UnparsedAddress",
  "City",
  "StateOrProvince",
  "PostalCode",
  "BedroomsTotal",
  "BathroomsTotalInteger",
  "LivingArea",
  "LotSizeAcres",
  "YearBuilt",
  "PublicRemarks",
] as const satisfies readonly (keyof Property)[];

export type ClientListing = Pick<Property, (typeof CLIENT_LISTING_FIELDS)[number]> & {
  /** Set only for a closed listing. */
  ClosePrice: number | null;
  CloseDate: string | null;
  /** Attribution: names only, no phone, email, or ID. */
  ListOfficeName: string;
  ListAgentFullName: string;
  /**
   * The application's address for each photo shown. It carries that photo's key
   * and nothing else about the file: no storage path, size, or hash.
   */
  photoUrls: string[];
};

export type ClientListingSource = {
  listing: Property;
  agentName: string;
  officeName: string;
  /** Keys of photos only, in the order to show them. */
  photoKeys: readonly string[];
  /**
   * The address a photo is fetched from. Members' copies use the members-only
   * photo address; a shared page gives an address under its own link.
   */
  photoUrl?: (mediaKey: string) => string;
};

/**
 * Builds a new object holding only what a client may be given. Where the seller
 * has withheld the address, the street address is not among it.
 */
export function toClientListing(source: ClientListingSource): ClientListing {
  const copy = toMemberCopy(source);
  return source.listing.InternetAddressDisplayYN ? copy : { ...copy, UnparsedAddress: withheldAddress(source.listing), PostalCode: fiveDigitZip(source.listing.PostalCode) };
}

/**
 * The same fields for a member's own copy, address included whatever the
 * seller's choice. An agent copy is built on this, and is never given to a client.
 */
export function toMemberCopy({ listing, agentName, officeName, photoKeys, photoUrl }: ClientListingSource): ClientListing {
  const copied = Object.fromEntries(CLIENT_LISTING_FIELDS.map((field) => [field, listing[field]])) as Pick<
    Property,
    (typeof CLIENT_LISTING_FIELDS)[number]
  >;
  const closed = listing.StandardStatus === "Closed";
  return {
    ...copied,
    ClosePrice: closed ? listing.ClosePrice : null,
    CloseDate: closed ? listing.CloseDate : null,
    ListOfficeName: officeName,
    ListAgentFullName: agentName,
    photoUrls: photoKeys.map(photoUrl ?? ((key) => `/media/${key}`)),
  };
}
