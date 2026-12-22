import {
  describeFieldCriteria,
  fieldCriteriaFromParams,
  fieldCriteriaFromStored,
  fieldCriteriaToParams,
  type FieldCriteria,
  type FieldDefinition,
} from "./listing-fields";
import { sightOf } from "./access";
import { CLOSED_WITHIN, SEARCH_SORTS, parseBounds, searchWords, type ClosedWithin, type SearchFilters, type SearchSort } from "./listings";
import { PROPERTY_TYPES, STANDARD_STATUSES, type PropertyType, type StandardStatus } from "./lookups";
import { isCalendarDate, isOwnKey } from "./validation";

/*
 * The one definition of what a listing search can be asked for. The search page
 * reads its address through it, and saved searches store exactly this and
 * nothing else, so a saved search can only ever replay an ordinary search.
 *
 * What may be asked of described fields comes from their definitions, which the
 * caller reads (listFieldDefinitions) and passes in. They are not optional: a
 * caller that forgot them would quietly widen the search.
 */
export type SearchCriteria = {
  /** One box for an address, city, ZIP code or listing number. "q" in an address. */
  text?: string;
  listingId?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  minPrice?: number;
  maxPrice?: number;
  minBeds?: number;
  maxBeds?: number;
  minBaths?: number;
  maxBaths?: number;
  minLivingArea?: number;
  maxLivingArea?: number;
  minLotSizeAcres?: number;
  maxLotSizeAcres?: number;
  minYearBuilt?: number;
  maxYearBuilt?: number;
  /** Always explicit. An empty list means every status. */
  statuses: StandardStatus[];
  /** Absent means every type. */
  propertyTypes?: PropertyType[];
  /** What is asked of described fields, by field name. */
  fields?: FieldCriteria;
  /** Association dues by the month, the total of the fees reported. */
  minMonthlyDues?: number;
  maxMonthlyDues?: number;
  closedFrom?: string;
  closedTo?: string;
  /**
   * Stored as the period, never as the dates it came to, so a saved search for
   * the last 90 days is always the 90 dates that end on the day it is run. Dates that were
   * typed in stay as typed.
   */
  closedWithin?: ClosedWithin;
  minClosePrice?: number;
  maxClosePrice?: number;
  sort: SearchSort;
  /** A map area as "west,south,east,north". */
  bounds?: string;
  /**
   * "Only my listings". Stored as this choice, never as a member's key, so it
   * always means whoever is running the search.
   */
  mine: boolean;
};

export const DEFAULT_STATUSES: StandardStatus[] = ["Active", "Coming Soon"];
export const DEFAULT_CRITERIA: SearchCriteria = { statuses: DEFAULT_STATUSES, sort: "changed", mine: false };

type Params = Record<string, string | string[] | undefined>;

const TEXT_FIELDS = ["listingId", "address", "city", "postalCode"] as const;
const NUMBER_FIELDS = [
  "minPrice", "maxPrice", "minBeds", "maxBeds", "minBaths", "maxBaths", "minLivingArea", "maxLivingArea", "minLotSizeAcres", "maxLotSizeAcres",
  "minYearBuilt", "maxYearBuilt", "minClosePrice", "maxClosePrice", "minMonthlyDues", "maxMonthlyDues",
] as const;
const DATE_FIELDS = ["closedFrom", "closedTo"] as const;

const LABELS: Record<string, string> = {
  text: "address, city, ZIP code or listing number",
  listingId: "listing number",
  address: "address",
  city: "city",
  postalCode: "ZIP code",
  minPrice: "minimum price",
  maxPrice: "maximum price",
  minBeds: "minimum bedrooms",
  maxBeds: "maximum bedrooms",
  minBaths: "minimum bathrooms",
  maxBaths: "maximum bathrooms",
  minLivingArea: "minimum living area",
  maxLivingArea: "maximum living area",
  minLotSizeAcres: "minimum lot size",
  maxLotSizeAcres: "maximum lot size",
  minYearBuilt: "earliest year built",
  maxYearBuilt: "latest year built",
  closedWithin: "how recently closed",
  closedFrom: "closed on or after",
  closedTo: "closed on or before",
  minClosePrice: "minimum close price",
  maxClosePrice: "maximum close price",
  minMonthlyDues: "minimum association dues",
  maxMonthlyDues: "maximum association dues",
  sort: "sort order",
  bounds: "map area",
  statuses: "status",
  propertyTypes: "property type",
  mine: "only my listings",
};

const isStatus = (v: unknown): v is StandardStatus => (STANDARD_STATUSES as readonly unknown[]).includes(v);
const isPropertyType = (v: unknown): v is PropertyType => (PROPERTY_TYPES as readonly unknown[]).includes(v);
const isDate = isCalendarDate;
const isClosedWithin = (v: unknown): v is ClosedWithin => isOwnKey(CLOSED_WITHIN, v);
/** Text with no word in it asks nothing. */
const cleanWords = (v: unknown): string | undefined => {
  const s = cleanText(v);
  return s && searchWords(s).length ? s : undefined;
};
const isSort = (v: unknown): v is SearchSort => isOwnKey(SEARCH_SORTS, v);
const cleanText = (v: unknown): string | undefined => {
  const s = typeof v === "string" ? v.trim().slice(0, 200) : "";
  return s === "" ? undefined : s;
};
const cleanNumber = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[$,\s]/g, "")) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Criteria from a search page address. Anything it does not recognise is left out. */
export function criteriaFromParams(p: Params, definitions: readonly FieldDefinition[]): SearchCriteria {
  const out: SearchCriteria = { ...DEFAULT_CRITERIA };
  for (const f of TEXT_FIELDS) out[f] = cleanText(first(p[f]));
  const text = cleanWords(first(p.q));
  if (text) out.text = text;
  for (const f of NUMBER_FIELDS) out[f] = cleanNumber(first(p[f]));
  for (const f of DATE_FIELDS) out[f] = isDate(first(p[f])) ? first(p[f]) : undefined;
  const closedWithin = first(p.closedWithin);
  if (isClosedWithin(closedWithin)) out.closedWithin = closedWithin;
  // "s" marks a submitted search, where no ticked status means every status.
  out.statuses = p.s !== undefined ? ([] as string[]).concat(p.status ?? []).filter(isStatus) : DEFAULT_STATUSES;
  const types = ([] as string[]).concat(p.type ?? []).filter(isPropertyType);
  out.propertyTypes = types.length ? types : undefined;
  out.fields = fieldCriteriaFromParams(definitions, p);
  const sort = first(p.sort);
  out.sort = isSort(sort) ? sort : "changed";
  const bounds = first(p.bounds);
  out.bounds = parseBounds(bounds) ? bounds : undefined;
  out.mine = first(p.mine) === "1";
  return out;
}

/** The search page address that asks for these criteria. */
export function criteriaToParams(c: SearchCriteria): URLSearchParams {
  const params = new URLSearchParams({ s: "1" });
  for (const f of [...TEXT_FIELDS, ...DATE_FIELDS]) if (c[f]) params.set(f, c[f]!);
  for (const f of NUMBER_FIELDS) if (c[f] != null) params.set(f, String(c[f]));
  if (c.text) params.set("q", c.text);
  if (c.closedWithin) params.set("closedWithin", c.closedWithin);
  for (const status of c.statuses) params.append("status", status);
  for (const type of c.propertyTypes ?? []) params.append("type", type);
  fieldCriteriaToParams(c.fields, params);
  if (c.sort !== "changed") params.set("sort", c.sort);
  if (c.bounds) params.set("bounds", c.bounds);
  if (c.mine) params.set("mine", "1");
  return params;
}

/**
 * Criteria read back from storage, checked again as though they had just been
 * typed. Whatever the application no longer accepts is dropped and named, so the
 * member can be told their search was widened.
 */
export function criteriaFromStored(stored: unknown, definitions: readonly FieldDefinition[]): { criteria: SearchCriteria; ignored: string[] } {
  const raw = (stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}) as Record<string, unknown>;
  const criteria: SearchCriteria = { ...DEFAULT_CRITERIA, statuses: [] };
  const ignored: string[] = [];
  const known = new Set<string>([...TEXT_FIELDS, ...NUMBER_FIELDS, ...DATE_FIELDS, "text", "closedWithin", "statuses", "propertyTypes", "fields", "sort", "bounds", "mine"]);

  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    if (!known.has(key)) {
      // Never echo an unrecognised name back to the page.
      ignored.push("a criterion this version does not recognise");
      continue;
    }
    if ((TEXT_FIELDS as readonly string[]).includes(key)) {
      const v = cleanText(value);
      if (v === undefined) ignored.push(LABELS[key]);
      else criteria[key as (typeof TEXT_FIELDS)[number]] = v;
    } else if ((NUMBER_FIELDS as readonly string[]).includes(key)) {
      const v = cleanNumber(value);
      if (v === undefined) ignored.push(LABELS[key]);
      else criteria[key as (typeof NUMBER_FIELDS)[number]] = v;
    } else if ((DATE_FIELDS as readonly string[]).includes(key)) {
      if (isDate(value)) criteria[key as (typeof DATE_FIELDS)[number]] = value;
      else ignored.push(LABELS[key]);
    } else if (key === "text") {
      const v = cleanWords(value);
      if (v === undefined) ignored.push(LABELS.text);
      else criteria.text = v;
    } else if (key === "closedWithin") {
      if (isClosedWithin(value)) criteria.closedWithin = value;
      else ignored.push(LABELS.closedWithin);
    } else if (key === "statuses") {
      const list = Array.isArray(value) ? value : [];
      criteria.statuses = list.filter(isStatus);
      const dropped = list.filter((s) => !isStatus(s)).length;
      if (!Array.isArray(value)) ignored.push(LABELS.statuses);
      else if (dropped > 0) ignored.push(dropped === 1 ? "one status" : `${dropped} statuses`);
    } else if (key === "propertyTypes") {
      const list = Array.isArray(value) ? value.filter(isPropertyType) : [];
      if (list.length) criteria.propertyTypes = list;
      if (!Array.isArray(value) || list.length !== value.length) ignored.push(LABELS.propertyTypes);
    } else if (key === "fields") {
      const read = fieldCriteriaFromStored(definitions, value);
      if (read.criteria) criteria.fields = read.criteria;
      ignored.push(...read.ignored);
    } else if (key === "sort") {
      if (isSort(value)) criteria.sort = value;
      else ignored.push(LABELS.sort);
    } else if (key === "bounds") {
      if (typeof value === "string" && parseBounds(value)) criteria.bounds = value;
      else ignored.push(LABELS.bounds);
    } else if (key === "mine") {
      if (typeof value === "boolean") criteria.mine = value;
      else ignored.push(LABELS.mine);
    }
  }
  return { criteria, ignored: [...new Set(ignored)] };
}

/** The filters the search itself takes, for a particular member. */
export function criteriaToFilters(c: SearchCriteria, member: { MemberKey: string; OsmlsRole: string; MemberStatus?: string; OsmlsBrokerageKey?: string | null }): SearchFilters {
  return {
    // What this member may see of listings filed for a brokerage alone. One whose status or brokerage is not known sees none.
    seenAs: sightOf(member.MemberStatus == null ? null : { MemberStatus: member.MemberStatus, OsmlsRole: member.OsmlsRole, OsmlsBrokerageKey: member.OsmlsBrokerageKey }),
    text: c.text,
    listingId: c.listingId,
    address: c.address,
    city: c.city,
    postalCode: c.postalCode,
    minPrice: c.minPrice,
    maxPrice: c.maxPrice,
    minBeds: c.minBeds,
    maxBeds: c.maxBeds,
    minBaths: c.minBaths,
    maxBaths: c.maxBaths,
    minLivingArea: c.minLivingArea,
    maxLivingArea: c.maxLivingArea,
    minLotSizeAcres: c.minLotSizeAcres,
    maxLotSizeAcres: c.maxLotSizeAcres,
    minYearBuilt: c.minYearBuilt,
    maxYearBuilt: c.maxYearBuilt,
    statuses: c.statuses,
    propertyTypes: c.propertyTypes,
    fields: c.fields,
    minMonthlyDues: c.minMonthlyDues,
    maxMonthlyDues: c.maxMonthlyDues,
    closedFrom: c.closedFrom,
    closedTo: c.closedTo,
    closedWithin: c.closedWithin,
    minClosePrice: c.minClosePrice,
    maxClosePrice: c.maxClosePrice,
    sort: c.sort,
    bounds: parseBounds(c.bounds),
    // Always the member who is searching now.
    listAgentKey: c.mine && member.OsmlsRole === "agent" ? member.MemberKey : undefined,
  };
}

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

/** A range in words: "2 to 4", "2 or more", "up to 4". Null where neither end was given. */
const range = (min: number | undefined, max: number | undefined, say: (n: number) => string = (n) => n.toLocaleString("en-US")): string | null =>
  min == null && max == null ? null : min == null ? `up to ${say(max!)}` : max == null ? `${say(min)} or more` : min === max ? say(min) : `${say(min)} to ${say(max)}`;

/** The criteria in words, for lists of saved searches. */
export function describeCriteria(c: SearchCriteria, definitions: readonly FieldDefinition[]): string {
  const parts: string[] = [];
  if (c.mine) parts.push("My listings");
  parts.push(c.statuses.length ? c.statuses.join(", ") : "Every status");
  if (c.propertyTypes?.length) parts.push(c.propertyTypes.join(", "));
  if (c.text) parts.push(`"${c.text}"`);
  if (c.listingId) parts.push(`listing ${c.listingId}`);
  if (c.address) parts.push(`address contains "${c.address}"`);
  if (c.city) parts.push(`in ${c.city}`);
  if (c.postalCode) parts.push(`ZIP ${c.postalCode}`);
  if (c.minPrice != null || c.maxPrice != null)
    parts.push(`price ${c.minPrice != null ? money(c.minPrice) : "any"} to ${c.maxPrice != null ? money(c.maxPrice) : "any"}`);
  if (c.minBeds != null || c.maxBeds != null) parts.push(c.maxBeds == null ? `${c.minBeds}+ beds` : `${range(c.minBeds, c.maxBeds)} beds`);
  if (c.minBaths != null || c.maxBaths != null) parts.push(c.maxBaths == null ? `${c.minBaths}+ baths` : `${range(c.minBaths, c.maxBaths)} baths`);
  const area = range(c.minLivingArea, c.maxLivingArea);
  if (area) parts.push(`living area: ${area} sq ft`);
  const lot = range(c.minLotSizeAcres, c.maxLotSizeAcres);
  if (lot) parts.push(`lot size: ${lot} acres`);
  if (c.minYearBuilt != null || c.maxYearBuilt != null)
    parts.push(c.maxYearBuilt == null ? `built ${c.minYearBuilt} or later` : c.minYearBuilt == null ? `built ${c.maxYearBuilt} or earlier` : `built ${range(c.minYearBuilt, c.maxYearBuilt, String)}`);
  parts.push(...describeFieldCriteria(definitions, c.fields));
  if (c.minMonthlyDues != null || c.maxMonthlyDues != null)
    parts.push(`association dues ${c.minMonthlyDues != null ? money(c.minMonthlyDues) : "any"} to ${c.maxMonthlyDues != null ? money(c.maxMonthlyDues) : "any"} a month`);
  if (c.closedWithin) parts.push(`closed in the last ${CLOSED_WITHIN[c.closedWithin]}`);
  if (c.closedFrom || c.closedTo) parts.push(`closed ${c.closedFrom ?? "any time"} to ${c.closedTo ?? "now"}`);
  if (c.minClosePrice != null || c.maxClosePrice != null)
    parts.push(`close price ${c.minClosePrice != null ? money(c.minClosePrice) : "any"} to ${c.maxClosePrice != null ? money(c.maxClosePrice) : "any"}`);
  if (c.bounds) parts.push("within a map area");
  if (c.sort !== "changed" && isSort(c.sort)) parts.push(`sorted by ${SEARCH_SORTS[c.sort].toLowerCase()}`);
  return parts.join(" · ");
}
