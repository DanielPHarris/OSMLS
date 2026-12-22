import { fieldsFor, type FieldDefinition } from "./listing-fields";
import { BUYER_REPRESENTATIONS, SEEN_BY, SEEN_BY_OFFERED } from "./lookups";
import { hasRooms } from "./rules/local";

/*
 * What the listing entry form asks, in the sections it is asked in. The same
 * description draws the form for a listing and the one for a draft, names what
 * a draft still needs, and says which answers a draft may hold.
 *
 * Sections here are where the questions OSMLS has built in go. A described
 * field names its own section: one of these, or any other, which then appears
 * after "Property" in the order its fields were added.
 */

export const ADDRESS = "Address and location";
export const AGREEMENT = "Listing agreement and price";
export const DISPLAY = "Who sees this listing";
export const PROPERTY = "Property";
export const UNSORTED = "More about the property";
export const PHOTOS = "Photos";
export const REMARKS = "Remarks";
export const SHOWING = "Showing";

export type EntryField = {
  name: string;
  label: string;
  section: string;
  /** Columns of six. On a phone, anything under four shares a line with one other. */
  width: 1 | 2 | 3 | 4 | 6;
  input: "text" | "decimal" | "whole" | "date" | "long" | "status" | "type" | "ticks" | "yesno" | "choice" | "pin";
  required?: boolean;
  hint?: string;
  maxLength?: number;
  /** Asked only of a listing: a draft has no status and no sale. */
  listingOnly?: boolean;
  rooms?: boolean;
  choices?: readonly string[];
  /** Asked only where this MLS takes listings filed for their brokerage alone. */
  brokerageOnly?: true;
  /** A question that always has an answer: what it is until someone says otherwise. Never shown as "Not answered". */
  always?: string;
  /** Offered as the person types: the agents of this MLS. */
  suggest?: "members";
};

const BUILT_IN: readonly EntryField[] = [
  { name: "StreetNumber", label: "Street number", section: ADDRESS, width: 1, input: "text", required: true },
  { name: "StreetName", label: "Street name", section: ADDRESS, width: 4, input: "text", required: true },
  { name: "UnitNumber", label: "Unit", section: ADDRESS, width: 1, input: "text" },
  { name: "City", label: "City", section: ADDRESS, width: 3, input: "text", required: true },
  { name: "StateOrProvince", label: "State", section: ADDRESS, width: 1, input: "text", required: true, maxLength: 2 },
  { name: "PostalCode", label: "ZIP code", section: ADDRESS, width: 2, input: "text", required: true },
  { name: "CountyOrParish", label: "County", section: ADDRESS, width: 3, input: "text", maxLength: 80 },
  { name: "ParcelNumber", label: "Parcel number", section: ADDRESS, width: 3, input: "text", maxLength: 50, hint: "With the county, this is how a relisting of the same property is recognised." },
  { name: "Latitude", label: "Latitude", section: ADDRESS, width: 2, input: "pin" },
  { name: "Longitude", label: "Longitude", section: ADDRESS, width: 2, input: "pin" },
  { name: "StandardStatus", label: "Status", section: AGREEMENT, width: 2, input: "status", required: true, listingOnly: true },
  { name: "ListPrice", label: "List price", section: AGREEMENT, width: 2, input: "decimal", required: true },
  { name: "ListingContractDate", label: "Listing contract date", section: AGREEMENT, width: 2, input: "date", required: true },
  { name: "ExpirationDate", label: "Listing agreement expires", section: AGREEMENT, width: 2, input: "date", required: true, hint: "The listing expires by itself when this passes. Seen only by the listing agent, the responsible broker and managers, and MLS staff." },
  { name: "ClosePrice", label: "Close price", section: AGREEMENT, width: 2, input: "decimal", hint: "Only for closed listings.", listingOnly: true },
  { name: "CloseDate", label: "Close date", section: AGREEMENT, width: 2, input: "date", hint: "Only for closed listings.", listingOnly: true },
  { name: "OsmlsBuyerRepresentation", label: "Buyer represented by", section: AGREEMENT, width: 2, input: "choice", choices: BUYER_REPRESENTATIONS, hint: "Only for closed listings.", listingOnly: true },
  { name: "BuyerAgentMemberId", label: "Buyer's agent", section: AGREEMENT, width: 4, input: "text", hint: "For an agent of this MLS. Type their name and choose them.", listingOnly: true, suggest: "members" },
  { name: "BuyerAgentFullName", label: "Buyer's agent's name", section: AGREEMENT, width: 3, input: "text", maxLength: 150, hint: "For an agent outside this MLS.", listingOnly: true },
  { name: "BuyerOfficeName", label: "Buyer's agent's office", section: AGREEMENT, width: 3, input: "text", maxLength: 150, hint: "For an agent outside this MLS.", listingOnly: true },
  { name: "OsmlsSeenBy", label: "Seen by", section: DISPLAY, width: 3, input: "choice", choices: SEEN_BY_OFFERED, always: "Everyone", hint: "The seller's instruction. Members only keeps the listing off client links, client copies and public sites." },
  { name: "OsmlsSellerSignedInstruction", label: "The seller has signed that instruction", section: DISPLAY, width: 6, input: "yesno", brokerageOnly: true, hint: "Asked when a listing is filed for the listing brokerage only. No other member of this MLS will see it, and it goes to no feed or client." },
  { name: "InternetAddressDisplayYN", label: "Show the address publicly", section: DISPLAY, width: 3, input: "yesno", always: "yes", hint: "No keeps the street address and map position off client links, client copies and public sites. Members still see them." },
  { name: "PropertyType", label: "Property type", section: PROPERTY, width: 2, input: "type", required: true },
  { name: "BedroomsTotal", label: "Bedrooms", section: PROPERTY, width: 2, input: "whole", required: true, rooms: true },
  { name: "BathroomsTotalInteger", label: "Bathrooms", section: PROPERTY, width: 2, input: "whole", required: true, rooms: true, hint: "All of them, of every size." },
  { name: "LivingArea", label: "Living area (sq ft)", section: PROPERTY, width: 2, input: "whole" },
  { name: "LotSizeAcres", label: "Lot size (acres)", section: PROPERTY, width: 2, input: "decimal" },
  { name: "YearBuilt", label: "Year built", section: PROPERTY, width: 2, input: "whole" },
  { name: "PublicRemarks", label: "Public remarks", section: REMARKS, width: 6, input: "long" },
  { name: "ShowingInstructions", label: "Showing instructions", section: SHOWING, width: 6, input: "long" },
  { name: "ShowingRequirements", label: "Showing requirements", section: SHOWING, width: 6, input: "ticks" },
  { name: "ShowingContactName", label: "Showing contact name", section: SHOWING, width: 3, input: "text", maxLength: 40 },
  { name: "ShowingContactPhone", label: "Showing contact phone", section: SHOWING, width: 3, input: "text", maxLength: 16 },
  { name: "ShowingContactType", label: "Showing contact is the", section: SHOWING, width: 6, input: "ticks" },
  { name: "LockBoxType", label: "Lockbox type", section: SHOWING, width: 6, input: "ticks" },
  { name: "LockBoxLocation", label: "Lockbox location", section: SHOWING, width: 6, input: "text", maxLength: 255 },
];

/** Names of the built-in questions a draft can answer. */
export const DRAFT_BUILT_IN: ReadonlySet<string> = new Set(BUILT_IN.filter((f) => !f.listingOnly).map((f) => f.name));

const described = (d: FieldDefinition): EntryField => ({
  name: d.name,
  label: d.label,
  section: d.section ?? UNSORTED,
  width: 2,
  input: d.kind === "boolean" ? "yesno" : d.kind === "choice" ? "choice" : d.increment === 1 ? "whole" : "decimal",
  choices: d.kind === "choice" ? d.choices : undefined,
});

export const labelOf = (definitions: readonly FieldDefinition[], name: string): string => [...BUILT_IN, ...definitions].find((f) => f.name === name)?.label ?? name;

/** Every question asked about a property of this type. With no type chosen yet, only those asked of all of them. */
export function questionsFor(definitions: readonly FieldDefinition[], propertyType: string, draft: boolean, mls: { brokerageOnly?: boolean } = {}): EntryField[] {
  return [
    ...BUILT_IN.filter((f) => !(draft && f.listingOnly) && (!f.rooms || (propertyType !== "" && hasRooms(propertyType))) && (!f.brokerageOnly || mls.brokerageOnly))
      // Filing for the brokerage alone is offered only where the MLS takes such listings.
      .map((f) => (f.name === "OsmlsSeenBy" && mls.brokerageOnly ? { ...f, choices: SEEN_BY, hint: "The seller's instruction. Members only keeps the listing off client links, client copies and public sites. Listing brokerage only also keeps it from every other member of this MLS." } : f)),
    ...fieldsFor(definitions, propertyType).map(described),
  ];
}

/** The sections of a form, in order, each with its questions. */
export function sectionsOf(questions: readonly EntryField[], photos: boolean): { name: string; questions: EntryField[] }[] {
  const others = [...new Set(questions.map((q) => q.section))].filter((s) => ![ADDRESS, AGREEMENT, DISPLAY, PROPERTY, PHOTOS, REMARKS, SHOWING, UNSORTED].includes(s));
  return [ADDRESS, AGREEMENT, DISPLAY, PROPERTY, UNSORTED, ...others, PHOTOS, REMARKS, SHOWING]
    .map((name) => ({ name, questions: questions.filter((q) => q.section === name) }))
    .filter((s) => s.questions.length > 0 || (photos && s.name === PHOTOS));
}

/** Labels of the answers given that do not apply to a property of this type. */
export const notFor = (definitions: readonly FieldDefinition[], propertyType: string, answered: (name: string) => boolean): string[] => [
  ...BUILT_IN.filter((f) => f.rooms && !hasRooms(propertyType) && answered(f.name)).map((f) => f.label),
  ...definitions.filter((d) => answered(d.name) && !(d.propertyTypes as string[]).includes(propertyType)).map((d) => d.label),
];
