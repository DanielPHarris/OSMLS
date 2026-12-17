import { describe, expect, it } from "vitest";
import type { FieldDefinition } from "../src/lib/listing-fields";
import { CLOSED_WITHIN } from "../src/lib/listings";
import { PROPERTY_TYPES, STANDARD_STATUSES } from "../src/lib/lookups";
import { criteriaFromParams, criteriaToParams } from "../src/lib/search-criteria";
import { isAsked, paramsOf, readDate, readNumber, sayFilter, searchFields } from "../src/lib/search-fields";

const definition = (changes: Partial<FieldDefinition>): FieldDefinition => ({
  name: "GarageSpaces", label: "Garage spaces", kind: "number", choices: [], increment: 0.5, minimum: null, maximum: null,
  propertyTypes: ["Residential"], searchable: true, retired: false, section: null, ...changes,
});
const DEFINITIONS = [
  definition({}),
  definition({ name: "PoolPrivateYN", label: "Private pool", kind: "boolean", increment: null }),
  definition({ name: "Heating", label: "Heating", kind: "choice", choices: ["Gas", "Heat pump"], increment: null }),
  definition({ name: "AssociationFee", label: "Fee", kind: "amount", increment: null, searchable: false }),
  definition({ name: "OldYN", label: "Old", kind: "boolean", increment: null, retired: true }),
];
const offered = (changes: Partial<Parameters<typeof searchFields>[0]> = {}) =>
  searchFields({ definitions: DEFINITIONS, inUse: [], duesInUse: false, statuses: STANDARD_STATUSES, propertyTypes: PROPERTY_TYPES, closedWithin: CLOSED_WITHIN, ...changes });
const ALL = {
  s: "1", q: "oak", listingId: "OS1", address: "Oak", city: "Port Alder", postalCode: "98001", minPrice: "1", maxPrice: "2", minBeds: "1", maxBeds: "2", minBaths: "1", maxBaths: "2",
  minLivingArea: "1", maxLivingArea: "2", minLotSizeAcres: "1", maxLotSizeAcres: "2", minYearBuilt: "1990", maxYearBuilt: "2000", minMonthlyDues: "0", maxMonthlyDues: "9",
  closedFrom: "2026-01-01", closedTo: "2026-02-01", closedWithin: "90d", minClosePrice: "1", maxClosePrice: "2", status: ["Active"], type: ["Land"], sort: "price_low", bounds: "-123,47,-122,48", mine: "1",
  "GarageSpaces.min": "2", "GarageSpaces.max": "3", "PoolPrivateYN.is": "no", "Heating.is": "Gas", "OldYN.is": "yes",
};

describe("the filters on the search page", () => {
  it("leave nothing a search can ask out of sight", () => {
    const criteria = criteriaFromParams(ALL, DEFINITIONS);
    const asked = [...new Set(criteriaToParams(criteria).keys())];
    // Every criterion there is was given above, so one added later and forgotten here is noticed.
    expect(asked.sort()).toEqual(Object.keys(ALL).sort());
    const shown = offered({ inUse: Object.keys(criteria.fields!) }).flatMap(paramsOf);
    // The box, the sort order, the map area, "only my listings" and the mark of a search have their own places.
    expect(asked.filter((name) => !shown.includes(name)).sort()).toEqual(["bounds", "mine", "q", "s", "sort"]);
    expect(new Set(shown).size).toBe(shown.length);
  });

  it("offer a described field by its description, and a retired one only to a search that uses it", () => {
    const names = offered().map((f) => f.label);
    expect(names).toEqual(expect.arrayContaining(["Garage spaces", "Private pool", "Heating", "Association dues a month"]));
    expect(names).not.toContain("Old");
    expect(names).not.toContain("Fee");
    expect(offered({ inUse: ["OldYN"] }).map((f) => f.label)).toContain("Old");
    expect(offered({ definitions: [] }).map((f) => f.label)).not.toContain("Association dues a month");
  });

  it("say what is asked in a few words", () => {
    const say = (label: string, params: Record<string, string> | string) => sayFilter(offered().find((f) => f.label === label)!, new URLSearchParams(params));
    expect(say("Price", {})).toBe("Price");
    expect(say("Price", { minPrice: "500000" })).toBe("Price: $500,000+");
    expect(say("Price", { maxPrice: "1000000" })).toBe("Price: up to $1,000,000");
    expect(say("Bedrooms", { minBeds: "2", maxBeds: "4" })).toBe("Bedrooms: 2 to 4");
    expect(say("Bedrooms", { minBeds: "3", maxBeds: "3" })).toBe("Bedrooms: 3");
    expect(say("Year built", { minYearBuilt: "1990" })).toBe("Year built: 1990 or later");
    expect(say("Private pool", { "PoolPrivateYN.is": "no" })).toBe("Private pool: No");
    expect(say("Closing date", { closedWithin: "6m" })).toBe("Closed: last 6 months");
    expect(say("Closing date", { closedFrom: "2026-01-01", closedTo: "2026-06-30" })).toBe("Closed: 1/1/2026 to 6/30/2026");
    expect(say("Status", "status=Active&status=Coming+Soon")).toBe("Active, Coming Soon");
    expect(say("Status", "status=Active&status=Closed&status=Hold")).toBe("Status: 3 chosen");
    expect(isAsked(offered().find((f) => f.label === "Status")!, new URLSearchParams())).toBe(false);
  });

  it("read numbers and dates as people type them, and nothing else", () => {
    expect(["$1,250,000", "2.5", "0", "", "lots", "-1", "$"].map(readNumber)).toEqual([1250000, 2.5, 0, null, null, null, null]);
    expect(["3/15/2026", " 03/05/2026 ", "2/29/2028", "2/29/2026", "13/1/2026", "3/15/26", "2026-03-15", ""].map(readDate)).toEqual(["2026-03-15", "2026-03-05", "2028-02-29", null, null, null, null, null]);
  });
});
