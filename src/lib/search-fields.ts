import type { FieldDefinition } from "./listing-fields";

/*
 * What the search page offers as filters. Each filter is described, and the page
 * draws it from its description, so a searchable listing field added by its own
 * description is offered without programming. Used by the server and the browser:
 * nothing here may reach the database.
 *
 * A filter's value lives only in the page's address, under the names that
 * src/lib/search-criteria.ts reads.
 */

type Option = { value: string; label: string };
type Common = {
  id: string;
  label: string;
  group: string;
  /** Always in view on a wide screen, and first in the list on a phone. */
  common?: boolean;
  /** Only a closed listing can match, so asking it looks at closed listings. */
  closedOnly?: boolean;
  hint?: string;
};
export type SearchField = Common &
  (
    | { kind: "many"; param: string; options: Option[] }
    | { kind: "one"; param: string; options: Option[] }
    | { kind: "text"; param: string }
    | { kind: "range"; min: string; max: string; show: "number" | "money" | "year" }
    | { kind: "closed"; within: string; from: string; to: string; options: Option[] }
  );

const plain = (values: readonly string[]): Option[] => values.map((v) => ({ value: v, label: v }));
const YES_NO: Option[] = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];

/**
 * Every filter, in the order it is offered. `inUse` are the described fields the
 * search already asks about: a retired one is offered to nobody else.
 */
export function searchFields(given: {
  definitions: readonly FieldDefinition[];
  inUse: readonly string[];
  duesInUse: boolean;
  statuses: readonly string[];
  propertyTypes: readonly string[];
  closedWithin: Readonly<Record<string, string>>;
}): SearchField[] {
  const { definitions, inUse } = given;
  const dues = given.duesInUse || definitions.some((d) => d.name === "AssociationFee" && !d.retired);
  return [
    { id: "status", label: "Status", group: "Common", common: true, kind: "many", param: "status", options: plain(given.statuses), hint: "Nothing ticked means every status." },
    { id: "type", label: "Property type", group: "Common", common: true, kind: "many", param: "type", options: plain(given.propertyTypes), hint: "Nothing ticked means every type." },
    { id: "price", label: "Price", group: "Common", common: true, kind: "range", min: "minPrice", max: "maxPrice", show: "money" },
    { id: "beds", label: "Bedrooms", group: "Common", common: true, kind: "range", min: "minBeds", max: "maxBeds", show: "number" },
    { id: "baths", label: "Bathrooms", group: "Common", common: true, kind: "range", min: "minBaths", max: "maxBaths", show: "number" },
    { id: "area", label: "Living area (sq ft)", group: "Property", kind: "range", min: "minLivingArea", max: "maxLivingArea", show: "number" },
    { id: "lot", label: "Lot size (acres)", group: "Property", kind: "range", min: "minLotSizeAcres", max: "maxLotSizeAcres", show: "number" },
    { id: "year", label: "Year built", group: "Property", kind: "range", min: "minYearBuilt", max: "maxYearBuilt", show: "year" },
    ...(dues
      ? [{
          id: "dues", label: "Association dues a month", group: "Property", kind: "range" as const, min: "minMonthlyDues", max: "maxMonthlyDues", show: "money" as const,
          hint: "The total of the fees reported, by the month. No association counts as $0.",
        }]
      : []),
    ...definitions
      .filter((d) => (d.searchable && !d.retired) || inUse.includes(d.name))
      .map((d): SearchField => {
        // An id of its own kind, so that no field's name can be taken for a filter above.
        const base = { id: `field:${d.name}`, label: d.label, group: "Property" };
        if (d.kind === "boolean") return { ...base, kind: "one", param: `${d.name}.is`, options: YES_NO };
        if (d.kind === "choice") return { ...base, kind: "one", param: `${d.name}.is`, options: plain(d.choices) };
        return { ...base, kind: "range", min: `${d.name}.min`, max: `${d.name}.max`, show: d.kind === "amount" ? "money" : "number" };
      }),
    {
      id: "closed", label: "Closing date", group: "Sale", closedOnly: true, kind: "closed", within: "closedWithin", from: "closedFrom", to: "closedTo",
      options: Object.entries(given.closedWithin).map(([value, words]) => ({ value, label: `Last ${words}` })),
    },
    { id: "closePrice", label: "Closing price", group: "Sale", closedOnly: true, kind: "range", min: "minClosePrice", max: "maxClosePrice", show: "money" },
    { id: "listingId", label: "Listing number", group: "Address", kind: "text", param: "listingId" },
    { id: "address", label: "Address contains", group: "Address", kind: "text", param: "address" },
    { id: "city", label: "City", group: "Address", kind: "text", param: "city" },
    { id: "postalCode", label: "ZIP code", group: "Address", kind: "text", param: "postalCode", hint: "The whole ZIP code, or how it begins." },
  ];
}

/** The names a filter uses in the page's address. */
export function paramsOf(f: SearchField): string[] {
  if (f.kind === "range") return [f.min, f.max];
  if (f.kind === "closed") return [f.within, f.from, f.to];
  return [f.param];
}

export const isAsked = (f: SearchField, params: URLSearchParams): boolean => paramsOf(f).some((name) => !!params.get(name));

/** A number as typed, or null where it is not one the search understands. */
export function readNumber(typed: string): number | null {
  const n = Number(typed.replace(/[$,\s]/g, "") || NaN);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A date typed as month/day/year, as YYYY-MM-DD, or null where there is no such day. */
export function readDate(typed: string): string | null {
  const m = typed.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  return year >= 1000 && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null;
}
export const sayDate = (iso: string): string => {
  const [y, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}/${y}`;
};

/** A filter in a few words: its name, and what is asked of it. */
export function sayFilter(f: SearchField, params: URLSearchParams): string {
  if (!isAsked(f, params)) return f.label;
  if (f.kind === "many") {
    const values = params.getAll(f.param);
    return values.length > 2 ? `${f.label}: ${values.length} chosen` : values.join(", ");
  }
  if (f.kind === "text") return `${f.label}: ${params.get(f.param)}`;
  if (f.kind === "one") return `${f.label}: ${f.options.find((o) => o.value === params.get(f.param))?.label ?? params.get(f.param)}`;
  const between = (from: string | null, to: string | null, say: (v: string) => string, more: string) =>
    from && to ? (from === to ? say(from) : `${say(from)} to ${say(to)}`) : from ? `${say(from)} ${more}` : `up to ${say(to!)}`;
  if (f.kind === "closed") {
    const period = f.options.find((o) => o.value === params.get(f.within));
    return `Closed: ${period ? period.label.toLowerCase() : between(params.get(f.from), params.get(f.to), sayDate, "or later")}`;
  }
  const say = (v: string) => (f.show === "year" ? v : `${f.show === "money" ? "$" : ""}${Number(v).toLocaleString("en-US")}`);
  return `${f.label}: ${between(params.get(f.min), params.get(f.max), say, f.show === "year" ? "or later" : "or more")}`;
}
