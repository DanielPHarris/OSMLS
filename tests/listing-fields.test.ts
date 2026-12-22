import { questionsFor, sectionsOf } from "../src/lib/entry-form";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changedAnswers, checkAnswers, displayAnswer, readDefinition, retiredIn, type FieldDefinition } from "../src/lib/listing-fields";
import { monthlyDues, relationErrors } from "../src/lib/rules/field-relations";
import { DEFAULT_CRITERIA, criteriaFromParams, criteriaFromStored, criteriaToParams, describeCriteria } from "../src/lib/search-criteria";

const field = (d: Partial<FieldDefinition> & Pick<FieldDefinition, "name" | "kind">): FieldDefinition => ({
  label: d.name, choices: [], increment: d.kind === "number" ? 1 : null, minimum: null, maximum: null, propertyTypes: ["Residential"], searchable: true, retired: false, section: null, ...d,
});
const stories = field({ name: "Stories", label: "Stories", kind: "number", minimum: 1 });
const garage = field({ name: "GarageSpaces", label: "Garage spaces", kind: "number", increment: 0.5, minimum: 0, maximum: 99 });
const fee = field({ name: "Fee", label: "Fee", kind: "amount", minimum: 0, propertyTypes: ["Residential", "Land"] });
const pool = field({ name: "PoolYN", label: "Pool", kind: "boolean" });
const view = field({ name: "View", label: "View", kind: "choice", choices: ["Lake", "City"] });
const ALL = [stories, garage, fee, pool, view];

describe("answers to described fields", () => {
  it("reads each kind of answer", () => {
    expect(checkAnswers(ALL, "Residential", { GarageSpaces: " 2 ", Fee: "85.50", PoolYN: "no", View: "Lake" })).toEqual({
      answers: { GarageSpaces: 2, Fee: 85.5, PoolYN: false, View: "Lake" }, errors: {},
    });
  });

  it("keeps unanswered apart from zero and no", () => {
    expect(checkAnswers(ALL, "Residential", { GarageSpaces: "", PoolYN: "  " }).answers).toEqual({});
    expect(checkAnswers(ALL, "Residential", { GarageSpaces: "0", PoolYN: "no" }).answers).toEqual({ GarageSpaces: 0, PoolYN: false });
  });

  const refused: [string, unknown, RegExp][] = [
    ["Stories", "2.5", /whole number/], ["Stories", "two", /whole number/], ["Stories", "0x10", /whole number/], ["Stories", "1e1", /whole number/],
    ["GarageSpaces", "2.25", /steps of 0.5/], ["GarageSpaces", "2.50001", /steps of 0.5/], ["GarageSpaces", ".5", /steps of 0.5/], ["GarageSpaces", "two", /steps of 0.5/],
    ["GarageSpaces", "-1", /0 or more/], ["GarageSpaces", "100", /99 or less/],
    ["Fee", "1.234", /amount/], ["Fee", "NaN", /amount/], ["Fee", "Infinity", /amount/],
    ["PoolYN", "maybe", /yes or no/], ["View", "Ocean", /listed options/], ["View", "constructor", /listed options/],
  ];
  for (const [name, typed, why] of refused)
    it(`refuses ${name} = ${typed}`, () => {
      const { answers, errors } = checkAnswers(ALL, "Residential", { [name]: typed });
      expect(errors[name]).toMatch(why);
      expect(answers).toEqual({});
    });

  it("takes a number in the steps its description says, exactly", () => {
    const typed = (increment: number, value: string) => checkAnswers([{ ...garage, increment, maximum: null }], "Residential", { GarageSpaces: value });
    for (const [increment, value, stored] of [[0.5, "2.5", 2.5], [0.5, "2.50", 2.5], [0.5, "3", 3], [1, "3.0", 3], [0.1, "0.3", 0.3], [0.001, "123456789.123", 123456789.123], [0.25, "1.75", 1.75], [5, "10", 10]] as const)
      expect(typed(increment, value), `${value} by ${increment}`).toEqual({ answers: { GarageSpaces: stored }, errors: {} });
    for (const [increment, value] of [[0.1, "0.35"], [0.001, "123456789.1234"], [0.25, "1.8"], [5, "12"]] as const)
      expect(typed(increment, value).errors.GarageSpaces, `${value} by ${increment}`).toMatch(/steps of/);
  });

  it("refuses an answer to a question this property type is not asked, and ignores what is not a field", () => {
    expect(checkAnswers(ALL, "Land", { GarageSpaces: "2", Fee: "10", ListPrice: "5", Unknown: "x" })).toEqual({
      answers: { Fee: 10 }, errors: { GarageSpaces: "Garage spaces does not apply to Land." },
    });
  });

  const had = { propertyType: "Residential", answers: { GarageSpaces: 2, Fee: 40, PoolYN: true } };
  it("leaves alone what a form did not mention, and clears what it left blank", () => {
    expect(checkAnswers(ALL, "Residential", {}, had).answers).toEqual(had.answers);
    expect(checkAnswers(ALL, "Residential", { GarageSpaces: "" }, had).answers).toEqual({ Fee: 40, PoolYN: true });
  });

  it("removes only what does not apply when the property type changes", () => {
    const after = checkAnswers(ALL, "Land", {}, had);
    expect(after).toEqual({ answers: { Fee: 40 }, errors: {} });
    expect(changedAnswers(had.answers, after.answers)).toEqual(["GarageSpaces", "PoolYN"]);
  });

  it("removes a retired field's answer too when it does not apply to the new type, and only then", () => {
    const retired = ALL.map((d) => ({ ...d, retired: true }));
    expect(checkAnswers(retired, "Land", {}, had).answers).toEqual({ Fee: 40 });
    expect(checkAnswers(retired, "Residential", {}, had).answers).toEqual(had.answers);
  });

  it("never makes an old listing impossible to save when a description becomes stricter", () => {
    const stricter = [{ ...garage, maximum: 1 }, { ...fee, propertyTypes: ["Land" as const] }, { ...pool, retired: true }];
    expect(checkAnswers(stricter, "Residential", { GarageSpaces: "2", Fee: "40", PoolYN: "yes" }, had)).toEqual({ answers: had.answers, errors: {} });
    expect(checkAnswers(stricter, "Residential", { GarageSpaces: "3" }, had).errors.GarageSpaces).toMatch(/1 or less/);
  });

  it("knows an unchanged answer however it is written, after the steps have become coarser", () => {
    const whole = [{ ...garage, increment: 1 }, { ...fee, maximum: 10 }];
    const before = { propertyType: "Residential", answers: { GarageSpaces: 2.5, Fee: 85.5 } };
    expect(checkAnswers(whole, "Residential", { GarageSpaces: "2.50", Fee: "85.50" }, before)).toEqual({ answers: before.answers, errors: {} });
    expect(checkAnswers(whole, "Residential", { GarageSpaces: "3.5" }, before).errors.GarageSpaces).toMatch(/whole number/);
  });

  it("shows an amount as money", () => {
    expect(displayAnswer(fee, "85.5")).toBe("$85.50");
    expect(displayAnswer(garage, "0")).toBe("0");
    expect(displayAnswer(garage, null)).toBeNull();
  });
});

describe("searching described fields", () => {
  const asked = { s: "1", type: ["Land", "Castle"], "GarageSpaces.min": "2.5", "Fee.max": "$1,200.50", "PoolYN.is": "no", "View.is": "Lake", "Nothing.min": "1", "GarageSpaces.is": "2" };
  const criteria = criteriaFromParams(asked, ALL);

  it("reads them from an address and ignores what is not a field or a type", () => {
    expect(criteria.propertyTypes).toEqual(["Land"]);
    expect(criteria.fields).toEqual({ GarageSpaces: { min: 2.5 }, Fee: { max: 1200.5 }, PoolYN: { is: false }, View: { is: "Lake" } });
  });

  it("goes to an address and back, and to storage and back, unchanged", () => {
    const params = criteriaToParams(criteria);
    expect(criteriaFromParams(Object.fromEntries([...new Set(params.keys())].map((k) => [k, params.getAll(k)])), ALL)).toEqual(criteria);
    const stored = criteriaFromStored(JSON.parse(JSON.stringify(criteria)), ALL);
    expect(stored.ignored).toEqual([]);
    expect(stored.criteria).toEqual(criteria);
  });

  it("never searches a field by itself that its description says cannot be", () => {
    const hidden = [{ ...fee, searchable: false }];
    expect(criteriaFromParams(asked, hidden).fields).toBeUndefined();
    expect(criteriaFromStored({ statuses: [], fields: { Fee: { max: 5 } } }, hidden).ignored).toEqual(["a listing field this installation does not have"]);
  });

  it("keeps association dues through an address, storage and words", () => {
    const dues = criteriaFromParams({ s: "1", minMonthlyDues: "0", maxMonthlyDues: "$150" }, []);
    expect(dues).toMatchObject({ minMonthlyDues: 0, maxMonthlyDues: 150 });
    expect(criteriaFromParams(Object.fromEntries(criteriaToParams(dues)), [])).toEqual(dues);
    expect(criteriaFromStored(JSON.parse(JSON.stringify(dues)), [])).toEqual({ criteria: dues, ignored: [] });
    expect(describeCriteria(dues, [])).toBe("Every status · association dues $0 to $150 a month");
  });

  it("says them in words", () => {
    expect(describeCriteria({ ...DEFAULT_CRITERIA, statuses: [], propertyTypes: ["Residential"], fields: { GarageSpaces: { min: 2 }, Fee: { min: 10, max: 20 }, PoolYN: { is: false } } }, ALL)).toBe(
      "Every status · Residential · garage spaces: 2 or more · fee: $10.00 to $20.00 · pool: no",
    );
  });

  it("keeps the meaning of a saved search when its field is retired, and says so", () => {
    const retired = [{ ...garage, retired: true }];
    const read = criteriaFromStored({ statuses: [], fields: { GarageSpaces: { min: 2 } } }, retired);
    expect(read).toMatchObject({ criteria: { fields: { GarageSpaces: { min: 2 } } }, ignored: [] });
    expect(retiredIn(retired, read.criteria.fields)).toEqual(["Garage spaces"]);
    expect(retiredIn([garage], read.criteria.fields)).toEqual([]);
  });

  it("names what stored criteria it could not use, without echoing a name it does not know", () => {
    expect(criteriaFromStored({ statuses: [], fields: { GarageSpaces: { min: 2, max: "lots" }, "<script>": { min: 1 } }, propertyTypes: ["Castle"] }, ALL).ignored.sort()).toEqual(
      ["a listing field this installation does not have", "garage spaces", "property type"],
    );
    expect(criteriaFromStored({ statuses: [], fields: "all" }, ALL).ignored).toEqual(["listing fields"]);
  });
});

describe("reading a description", () => {
  const good = { name: "PoolPrivateYN", label: "Private pool", kind: "boolean", propertyTypes: ["Residential"] };
  it("accepts a complete one", () => {
    expect(readDefinition(good)).toEqual({ definition: field({ name: "PoolPrivateYN", label: "Private pool", kind: "boolean" }) });
  });
  it.each(readdirSync("fields"))("accepts the ready-made fields/%s", (file) => {
    const raw = JSON.parse(readFileSync(`fields/${file}`, "utf8"));
    for (const one of Array.isArray(raw) ? raw : [raw]) expect(readDefinition(one)).toHaveProperty("definition");
  });

  it("takes any section an MLS names, and needs none", () => {
    expect(readDefinition({ ...good, section: " Water and irrigation " })).toMatchObject({ definition: { section: "Water and irrigation" } });
    expect(readDefinition(good)).toMatchObject({ definition: { section: null } });
  });

  it("takes a number as whole unless it says otherwise", () => {
    const number = { name: "Rooms", label: "Rooms", kind: "number", propertyTypes: ["Residential"] };
    expect(readDefinition(number)).toMatchObject({ definition: { increment: 1 } });
    expect(readDefinition({ ...number, increment: 0.5 })).toMatchObject({ definition: { increment: 0.5 } });
  });
  const bad: [string, object, RegExp][] = [
    ["a name that is not one", { name: "pool yn" }, /not a field name/], ["an inherited name", { name: "__proto__" }, /not a field name/],
    ["no label", { label: " " }, /label/], ["a kind it does not know", { kind: "colour" }, /kind must be/],
    ["choices on a yes or no", { choices: ["a"] }, /only a choice/], ["a choice with none", { kind: "choice" }, /needs its choices/],
    ["a repeated choice", { kind: "choice", choices: ["a", "a"] }, /twice/], ["a limit on a yes or no", { minimum: 1 }, /only a number/],
    ["limits the wrong way round", { kind: "number", minimum: 5, maximum: 1 }, /above/], ["no property type", { propertyTypes: [] }, /at least one/],
    ["an increment on a yes or no", { increment: 1 }, /only a number has an increment/], ["no increment at all", { kind: "number", increment: 0 }, /above zero/], ["an increment too fine", { kind: "number", increment: 0.00001 }, /four decimal/],
    ["an unknown property type", { propertyTypes: ["Castle"] }, /at least one/], ["a part it does not know", { colour: "red" }, /not part of a description/],
    ["a section with no name", { section: " " }, /section must be/], ["a section that is not words", { section: 3 }, /section must be/],
  ];
  for (const [what, change, why] of bad)
    it(`refuses ${what}`, () => expect(readDefinition({ ...good, ...change })).toMatchObject({ error: expect.stringMatching(why) }));
});

describe("the sections of the entry form", () => {
  const names = (definitions: FieldDefinition[], type = "Residential") => sectionsOf(questionsFor(definitions, type, true), true).map((s) => s.name);
  it("are the same for every MLS until a field names another, which then has its place with no programming", () => {
    expect(names([])).toEqual(["Address and location", "Listing agreement and price", "Who sees this listing", "Property", "Photos", "Remarks", "Showing"]);
    const well = field({ name: "Well", kind: "boolean", section: "Water and irrigation", propertyTypes: ["Residential"] });
    const view = field({ name: "View", kind: "boolean" });
    const hint = field({ name: "Hint", kind: "boolean", section: "Showing" });
    const sections = sectionsOf(questionsFor([well, view, hint], "Residential", true), true);
    expect(sections.map((s) => s.name)).toEqual(["Address and location", "Listing agreement and price", "Who sees this listing", "Property", "More about the property", "Water and irrigation", "Photos", "Remarks", "Showing"]);
    expect(sections.find((s) => s.name === "Showing")!.questions.at(-1)!.name).toBe("Hint");
    // A section with nothing to ask of this type of property is not there.
    expect(names([well], "Land")).not.toContain("Water and irrigation");
  });
  it("ask every question once, and a draft for no status or sale", () => {
    const listing = questionsFor([], "Residential", false).map((q) => q.name);
    const draft = questionsFor([], "Residential", true).map((q) => q.name);
    expect(new Set(listing).size).toBe(listing.length);
    expect(listing.filter((n) => !draft.includes(n))).toEqual(["StandardStatus", "ClosePrice", "CloseDate", "OsmlsBuyerRepresentation", "BuyerAgentMemberId", "BuyerAgentFullName", "BuyerOfficeName"]);
    expect(sectionsOf(questionsFor([], "Residential", false), false).flatMap((s) => s.questions)).toHaveLength(listing.length);
  });
});

describe("rules between fields", () => {
  const all = () => true;
  const baths = (full?: number, threeQuarter?: number, half?: number, quarter?: number) =>
    Object.fromEntries(Object.entries({ BathroomsFull: full, BathroomsThreeQuarter: threeQuarter, BathroomsHalf: half, BathroomsOneQuarter: quarter }).filter(([, v]) => v !== undefined)) as Record<string, number>;

  it.each([
    ["adds up", 3, baths(2, 1, 0, 0), null],
    ["adds up with a quarter bath", 3, baths(2, 0, 0, 1), null],
    ["has types not answered", 3, baths(2), null],
    ["has types not answered that already come to the total", 3, baths(2, 1), null],
    ["is not answered at all", 3, {}, null],
    ["is all zero", 0, baths(0, 0, 0, 0), null],
    ["comes to more", 3, baths(3, 1, 0, 0), /come to 4, which is more than the total of 3/],
    ["comes to more before it is finished", 3, baths(3, 1), /more than/],
    ["is complete and comes up short", 3, baths(2, 0, 0, 0), /come to 2, but the total is 3/],
  ] as const)("a bathroom breakdown that %s", (_what, total, answers, why) => {
    const { BathroomsTotalInteger: error } = relationErrors(answers, total, all);
    if (why) expect(error).toMatch(why);
    else expect(error).toBeUndefined();
  });

  // The cases agreed before this was built.
  it.each([
    ["no association", { AssociationYN: false }, 0],
    ["an association without dues", { AssociationYN: true, AssociationFee: 0 }, 0],
    ["$100 a month", { AssociationYN: true, AssociationFee: 100, AssociationFeeFrequency: "Monthly" }, 100],
    ["$100 a month and $300 a quarter", { AssociationYN: true, AssociationFee: 100, AssociationFeeFrequency: "Monthly", AssociationFee2: 300, AssociationFee2Frequency: "Quarterly" }, 200],
    ["an association and no fee reported", { AssociationYN: true }, null],
    ["nothing answered", {}, null],
    ["twice a year", { AssociationFee: 600, AssociationFeeFrequency: "Semi-Annually" }, 100],
    ["once a year", { AssociationFee: 1000, AssociationFeeFrequency: "Annually" }, 83.33],
    // Exactly half a cent over, which rounds up: 1201.86 / 12 is 100.155.
    ["half a cent", { AssociationFee: 1201.86, AssociationFeeFrequency: "Annually" }, 100.16],
    ["half a cent from two fees together", { AssociationFee: 0.01, AssociationFeeFrequency: "Quarterly", AssociationFee2: 0.02, AssociationFee2Frequency: "Annually" }, 0.01],
    ["a frequency it cannot compare", { AssociationFee: 100, AssociationFeeFrequency: "Weekly" }, null],
    ["a second fee it cannot compare", { AssociationFee: 100, AssociationFeeFrequency: "Monthly", AssociationFee2: 5, AssociationFee2Frequency: "Weekly" }, null],
  ] as const)("%s by the month", (_what, answers, expected) => {
    expect(monthlyDues({ OsmlsLocalFields: answers })).toBe(expected);
  });

  it("asks for what is missing between association answers, and for nothing the form does not ask", () => {
    const wrong = (answers: Parameters<typeof relationErrors>[0], asked = all) => Object.keys(relationErrors(answers, 2, asked)).sort();
    expect(wrong({ AssociationFee: 100 })).toEqual(["AssociationFeeFrequency"]);
    expect(wrong({ AssociationFee: 0 })).toEqual([]);
    expect(wrong({ AssociationFeeFrequency: "Monthly" })).toEqual(["AssociationFee"]);
    expect(wrong({ AssociationYN: false, AssociationFee: 0 })).toEqual(["AssociationYN"]);
    expect(wrong({ AssociationFee2: 50, AssociationFee2Frequency: "Monthly" })).toEqual(["AssociationFee"]);
    expect(wrong({ AssociationFee: 100 }, () => false)).toEqual([]);
  });
});
