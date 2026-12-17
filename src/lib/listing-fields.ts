import { PROPERTY_TYPES, type PropertyType } from "./lookups";
import { isOwnKey } from "./validation";

/*
 * Described listing fields: fields that are data, not code.
 *
 * A description says what a field is called, what kind of answer it takes and
 * which property types it applies to. Entry, validation, change history and
 * search all work from the description, so a new field of a kind listed here
 * needs no programming. This file knows kinds. It never names a field.
 *
 * Descriptions are kept in OsmlsFieldDefinition (src/lib/field-definitions.ts)
 * and answers in Property.OsmlsLocalFields. An answer that is not there was
 * never given: it is not zero and it is not "no".
 *
 * The database does not check the answers one by one, as it does a column.
 * Nothing may write them except through checkAnswers.
 */

export const FIELD_KINDS = ["number", "amount", "boolean", "choice"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export type FieldDefinition = {
  /** The Data Dictionary's name, where it has one. Never changes. */
  name: string;
  label: string;
  /** Never changes either: answers and saved searches depend on it. */
  kind: FieldKind;
  /** For a choice. Choices are added, never removed. */
  choices: string[];
  /** For a number: what it goes up in. 1 is whole numbers, 0.5 allows halves. Null for every other kind. */
  increment: number | null;
  minimum: number | null;
  maximum: number | null;
  propertyTypes: PropertyType[];
  /** Whether it can be searched by itself. One that can always can be: saved searches may ask about it. */
  searchable: boolean;
  /** No longer asked or offered. Answers already given are kept. */
  retired: boolean;
  /** The part of the entry form it is asked in, by the MLS's own name for it. Null where none was given. */
  section: string | null;
};

export type Answer = number | boolean | string;
export type Answers = Record<string, Answer>;

export const answersOf = (listing: { OsmlsLocalFields: unknown }): Answers => (listing.OsmlsLocalFields ?? {}) as Answers;

const appliesTo = (d: { propertyTypes: readonly string[] }, propertyType: string) => d.propertyTypes.includes(propertyType);

/** The fields an agent is asked for on this type of property. */
export const fieldsFor = <D extends { retired: boolean; propertyTypes: readonly string[] }>(definitions: readonly D[], propertyType: string): D[] =>
  definitions.filter((d) => !d.retired && appliesTo(d, propertyType));

/** An answer as the entry form carries it. */
export const answerAsInput = (answer: Answer | undefined): string =>
  answer === undefined ? "" : answer === true ? "yes" : answer === false ? "no" : String(answer);

/** An answer as it is recorded in change history: text, like every other field there. */
export const answerAsText = (answer: Answer | undefined): string | null =>
  answer === undefined ? null : answer === true ? "Yes" : answer === false ? "No" : String(answer);

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** An answer, or its text from change history, as a person would write it. */
export function displayAnswer(d: Pick<FieldDefinition, "kind">, text: string | null): string | null {
  if (text === null) return null;
  return d.kind === "amount" ? money.format(Number(text)) : text;
}

/** A plain decimal in ten-thousandths, exactly. Null if it is not one or is finer than that. */
function tenThousandths(typed: string): number | null {
  const m = /^(-?)(\d{1,9})(?:\.(\d{1,4})0*)?$/.exec(typed);
  // At most 13 digits, so a whole number JavaScript holds exactly.
  return m ? Number(`${m[1]}${m[2]}${(m[3] ?? "").padEnd(4, "0")}`) : null;
}

/** One typed value read as this kind of answer, or why it cannot be. */
function readAnswer(d: FieldDefinition, typed: string): { answer: Answer } | { error: string } {
  switch (d.kind) {
    case "number": {
      const increment = d.increment ?? 1;
      const n = tenThousandths(typed);
      if (n !== null && n % tenThousandths(String(increment))! === 0) return { answer: Number(typed) };
      return { error: increment === 1 ? `${d.label} must be a whole number.` : `${d.label} must be a number in steps of ${increment}.` };
    }
    case "amount":
      return /^-?\d{1,11}(\.\d{1,2})?$/.test(typed) ? { answer: Number(typed) } : { error: `${d.label} must be an amount, such as 125 or 125.50.` };
    case "boolean":
      return typed === "yes" || typed === "no" ? { answer: typed === "yes" } : { error: `${d.label} must be yes or no.` };
    case "choice":
      return d.choices.includes(typed) ? { answer: typed } : { error: `${d.label}: choose one of the listed options.` };
  }
}

/** Whether what was typed is the answer already there. A number is the same however it is written: 2.5 and 2.50. */
const isSameAnswer = (typed: string, had: Answer | undefined): boolean =>
  typed === answerAsInput(had) || (typeof had === "number" && /^-?\d+(\.\d+)?$/.test(typed) && Number(typed) === had);

/**
 * The answers a listing will have after a save, and what is wrong with any.
 *
 * - An answer that is not mentioned stays as it is, so a form opened before a
 *   field existed cannot erase anything. A blank one is cleared.
 * - An answer that has not changed is not checked again, so a description that
 *   became stricter never makes an old listing impossible to save.
 * - When the property type changes, answers that do not apply to the new type
 *   go, those of retired fields included. The change is in the listing's history.
 */
export function checkAnswers(
  definitions: readonly FieldDefinition[],
  propertyType: string,
  raw: Record<string, unknown>,
  current?: { propertyType: string; answers: Answers },
): { answers: Answers; errors: Record<string, string> } {
  const before = current?.answers ?? {};
  const answers: Answers = { ...before };
  const errors: Record<string, string> = {};
  for (const d of definitions) {
    const had = isOwnKey(before, d.name) ? before[d.name] : undefined;
    const typed = isOwnKey(raw, d.name) && raw[d.name] != null ? String(raw[d.name]).trim() : undefined;
    // Retired or not: an answer about a home does not describe the same place as land.
    if (!appliesTo(d, propertyType) && current && current.propertyType !== propertyType) delete answers[d.name];
    if (d.retired) continue;
    if (!appliesTo(d, propertyType)) {
      if (typed && !isSameAnswer(typed, had)) errors[d.name] = `${d.label} does not apply to ${propertyType}.`;
      continue;
    }
    if (typed === undefined || isSameAnswer(typed, had)) continue;
    if (typed === "") {
      delete answers[d.name];
      continue;
    }
    const read = readAnswer(d, typed);
    if ("error" in read) errors[d.name] = read.error;
    else if (typeof read.answer === "number" && d.minimum !== null && read.answer < d.minimum) errors[d.name] = `${d.label} must be ${d.minimum} or more.`;
    else if (typeof read.answer === "number" && d.maximum !== null && read.answer > d.maximum) errors[d.name] = `${d.label} must be ${d.maximum} or less.`;
    else answers[d.name] = read.answer;
  }
  return { answers, errors };
}

/** Names whose answers differ, in a steady order. */
export const changedAnswers = (before: Answers, after: Answers): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name] !== after[name]).sort();

// ---- Searching ----

/** What a search asks of one field. Numbers have a range; the other kinds have one value. */
export type FieldCriterion = { min?: number; max?: number; is?: boolean | string };
export type FieldCriteria = Record<string, FieldCriterion>;

const isNumeric = (d: FieldDefinition) => d.kind === "number" || d.kind === "amount";

/** A field's criterion from loose values, or null where they ask for nothing it understands. */
function readCriterion(d: FieldDefinition, asked: { min?: unknown; max?: unknown; is?: unknown }): FieldCriterion | null {
  if (isNumeric(d)) {
    const number = (v: unknown) => {
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[$,\s]/g, "")) : NaN;
      return Number.isFinite(n) ? n : undefined;
    };
    const [min, max] = [number(asked.min), number(asked.max)];
    if (min === undefined && max === undefined) return null;
    return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  }
  const read = readAnswer(d, typeof asked.is === "boolean" ? answerAsInput(asked.is) : String(asked.is ?? "").trim());
  return "answer" in read ? { is: read.answer as boolean | string } : null;
}

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** What an address asks of described fields: GarageSpaces.min=2, for example. Retired fields still count, for searches saved before. */
export function fieldCriteriaFromParams(definitions: readonly FieldDefinition[], p: Params): FieldCriteria | undefined {
  const out: FieldCriteria = {};
  for (const d of definitions.filter((x) => x.searchable)) {
    const criterion = readCriterion(d, { min: first(p[`${d.name}.min`]), max: first(p[`${d.name}.max`]), is: first(p[`${d.name}.is`]) });
    if (criterion) out[d.name] = criterion;
  }
  return Object.keys(out).length ? out : undefined;
}

export function fieldCriteriaToParams(criteria: FieldCriteria | undefined, params: URLSearchParams): void {
  for (const [name, c] of Object.entries(criteria ?? {})) {
    if (c.min !== undefined) params.set(`${name}.min`, String(c.min));
    if (c.max !== undefined) params.set(`${name}.max`, String(c.max));
    if (c.is !== undefined) params.set(`${name}.is`, answerAsInput(c.is));
  }
}

/** Stored criteria, checked again. `ignored` names what could not be understood. */
export function fieldCriteriaFromStored(definitions: readonly FieldDefinition[], stored: unknown): { criteria?: FieldCriteria; ignored: string[] } {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return { ignored: ["listing fields"] };
  const out: FieldCriteria = {};
  const ignored: string[] = [];
  for (const [name, asked] of Object.entries(stored)) {
    const d = definitions.find((x) => x.name === name && x.searchable);
    const given = (asked && typeof asked === "object" ? asked : {}) as FieldCriterion;
    const criterion = d ? readCriterion(d, given) : null;
    // A range with one end unreadable would be wider than was saved, so it is said.
    if (d && (!criterion || Object.keys(criterion).length !== Object.keys(given).length)) ignored.push(d.label.toLowerCase());
    // Never echo an unrecognised name back to the page.
    if (!d) ignored.push("a listing field this installation does not have");
    if (criterion) out[name] = criterion;
  }
  return { criteria: Object.keys(out).length ? out : undefined, ignored };
}

export function describeFieldCriteria(definitions: readonly FieldDefinition[], criteria: FieldCriteria | undefined): string[] {
  return definitions.flatMap((d) => {
    const c = criteria && isOwnKey(criteria, d.name) ? criteria[d.name] : undefined;
    if (!c) return [];
    const say = (n: number) => displayAnswer(d, String(n));
    const label = d.label.toLowerCase();
    if (c.is !== undefined) return [`${label}: ${answerAsText(c.is)?.toLowerCase()}`];
    if (c.min !== undefined && c.max !== undefined) return [c.min === c.max ? `${label}: ${say(c.min)}` : `${label}: ${say(c.min)} to ${say(c.max)}`];
    return [c.min !== undefined ? `${label}: ${say(c.min)} or more` : `${label}: ${say(c.max!)} or less`];
  });
}

/** Labels of retired fields a search still asks about. The search keeps its meaning; its owner is told. */
export const retiredIn = (definitions: readonly FieldDefinition[], criteria: FieldCriteria | undefined): string[] =>
  definitions.filter((d) => d.retired && criteria && isOwnKey(criteria, d.name)).map((d) => d.label);

// ---- Descriptions from outside ----

/** A description as it is written in a file. */
export function readDefinition(raw: unknown): { definition: FieldDefinition } | { error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "A description must be an object." };
  const r = raw as Record<string, unknown>;
  const known = ["name", "label", "kind", "choices", "increment", "minimum", "maximum", "propertyTypes", "searchable", "retired", "section"];
  const name = r.name;
  // A capital first, like the Data Dictionary. It also keeps a field apart from every other name a form or address carries.
  if (typeof name !== "string" || !/^[A-Z][A-Za-z0-9]{1,63}$/.test(name)) return { error: `"${String(name)}" is not a field name. Use the Data Dictionary's, such as GarageSpaces.` };
  const bad = (why: string) => ({ error: `${name}: ${why}` });
  const extra = Object.keys(r).find((k) => !known.includes(k));
  if (extra) return bad(`"${extra}" is not part of a description.`);
  if (typeof r.label !== "string" || !r.label.trim() || r.label.length > 80) return bad("label must be 1 to 80 characters.");
  if (!(FIELD_KINDS as readonly unknown[]).includes(r.kind)) return bad(`kind must be one of ${FIELD_KINDS.join(", ")}.`);
  const kind = r.kind as FieldKind;
  const choices = r.choices ?? [];
  if (!Array.isArray(choices) || !choices.every((c) => typeof c === "string" && c.trim() === c && c !== "" && c.length <= 100)) return bad("choices must be a list of words.");
  if ((kind === "choice") !== choices.length > 0) return bad(kind === "choice" ? "a choice needs its choices." : "only a choice has choices.");
  if (new Set(choices).size !== choices.length) return bad("a choice is listed twice.");
  if (r.increment !== undefined && r.increment !== null) {
    if (kind !== "number") return bad("only a number has an increment.");
    if (typeof r.increment !== "number" || !(r.increment > 0) || tenThousandths(String(r.increment)) === null) return bad("increment must be above zero, with at most four decimal places.");
  }
  const increment = kind === "number" ? ((r.increment as number | null | undefined) ?? 1) : null;
  const limit = (v: unknown) => v === undefined || v === null || (typeof v === "number" && Number.isFinite(v));
  if (!limit(r.minimum) || !limit(r.maximum)) return bad("minimum and maximum must be numbers.");
  const minimum = (r.minimum as number | undefined) ?? null;
  const maximum = (r.maximum as number | undefined) ?? null;
  if ((minimum !== null || maximum !== null) && kind !== "number" && kind !== "amount") return bad("only a number or an amount has a minimum or maximum.");
  if (minimum !== null && maximum !== null && minimum > maximum) return bad("minimum is above maximum.");
  const types = r.propertyTypes;
  if (!Array.isArray(types) || types.length === 0 || !types.every((t) => (PROPERTY_TYPES as readonly unknown[]).includes(t))) return bad(`propertyTypes must list at least one of: ${PROPERTY_TYPES.join(", ")}.`);
  if (r.searchable !== undefined && typeof r.searchable !== "boolean") return bad("searchable must be true or false.");
  if (r.retired !== undefined && typeof r.retired !== "boolean") return bad("retired must be true or false.");
  if (r.section !== undefined && r.section !== null && (typeof r.section !== "string" || !r.section.trim() || r.section.length > 60)) return bad("section must be 1 to 60 characters.");
  return {
    definition: { name, label: r.label.trim(), kind, choices: choices as string[], increment, minimum, maximum, propertyTypes: [...new Set(types as PropertyType[])], searchable: r.searchable !== false, retired: r.retired === true, section: typeof r.section === "string" ? r.section.trim() : null },
  };
}
