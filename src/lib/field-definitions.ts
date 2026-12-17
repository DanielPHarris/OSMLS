import { asc, eq, getTableColumns, sql } from "drizzle-orm";
import { db, type Tx } from "../db";
import { fieldDefinition, property } from "../db/schema";
import { readDefinition, type FieldDefinition } from "./listing-fields";

/*
 * Where the descriptions of listing fields are kept, and the one way they
 * change. They are read on every request that needs them, never remembered by
 * the process, so a description loaded into a running installation is in use
 * from the next page on, in every process.
 */

/** Every described field, retired ones included, in the order they are asked. */
export async function listFieldDefinitions(read: Tx | typeof db = db): Promise<FieldDefinition[]> {
  const rows = await read.select().from(fieldDefinition).orderBy(asc(fieldDefinition.Position));
  return rows.map((r) => ({
    name: r.FieldName,
    label: r.DisplayName,
    kind: r.Kind as FieldDefinition["kind"],
    choices: r.Choices,
    increment: r.Increment,
    minimum: r.Minimum,
    maximum: r.Maximum,
    propertyTypes: r.PropertyTypes as FieldDefinition["propertyTypes"],
    searchable: r.Searchable,
    retired: r.Retired,
    section: r.Section,
  }));
}

export class FieldDefinitionError extends Error {}

/**
 * Adds descriptions, and changes ones that exist, all or none of them.
 *
 * What cannot change is what answers already given and searches already saved
 * depend on: a field's name and kind, and the choices it has. Choices can be
 * added. A field is never deleted; it is retired, and can be brought back.
 */
export async function loadFieldDefinitions(raw: unknown): Promise<{ name: string; outcome: "added" | "changed" | "unchanged" }[]> {
  const list = Array.isArray(raw) ? raw : [raw];
  const wanted = list.map((item) => {
    const read = readDefinition(item);
    if ("error" in read) throw new FieldDefinitionError(read.error);
    if (Object.hasOwn(getTableColumns(property), read.definition.name)) throw new FieldDefinitionError(`${read.definition.name}: OSMLS already has this field built in.`);
    return read.definition;
  });
  if (wanted.length === 0) throw new FieldDefinitionError("There is nothing to load.");
  const twice = wanted.find((d, i) => wanted.findIndex((x) => x.name === d.name) !== i);
  if (twice) throw new FieldDefinitionError(`${twice.name}: described twice.`);

  return db.transaction(async (tx) => {
    // One load at a time. Reading is not held up.
    await tx.execute(sql`lock table ${fieldDefinition} in share row exclusive mode`);
    const existing = await listFieldDefinitions(tx);
    const done: { name: string; outcome: "added" | "changed" | "unchanged" }[] = [];
    for (const d of wanted) {
      const was = existing.find((x) => x.name === d.name);
      const values = {
        DisplayName: d.label,
        Choices: d.choices,
        Increment: d.increment,
        Minimum: d.minimum,
        Maximum: d.maximum,
        PropertyTypes: d.propertyTypes,
        Searchable: d.searchable,
        Retired: d.retired,
        Section: d.section,
      };
      if (!was) {
        await tx.insert(fieldDefinition).values({ FieldName: d.name, Kind: d.kind, ...values });
        done.push({ name: d.name, outcome: "added" });
        continue;
      }
      if (was.kind !== d.kind) throw new FieldDefinitionError(`${d.name}: its kind is ${was.kind} and cannot change. Answers and saved searches depend on it.`);
      const lost = was.choices.find((c) => !d.choices.includes(c));
      if (lost !== undefined) throw new FieldDefinitionError(`${d.name}: the choice "${lost}" cannot be removed. Listings and saved searches may use it.`);
      if (was.searchable && !d.searchable) throw new FieldDefinitionError(`${d.name}: it can be searched, and saved searches may ask about it, so that cannot be taken away. Retire it instead.`);
      if (JSON.stringify(was) === JSON.stringify(d)) {
        done.push({ name: d.name, outcome: "unchanged" });
        continue;
      }
      await tx.update(fieldDefinition).set({ ...values, ModificationTimestamp: new Date() }).where(eq(fieldDefinition.FieldName, d.name));
      done.push({ name: d.name, outcome: "changed" });
    }
    return done;
  });
}
