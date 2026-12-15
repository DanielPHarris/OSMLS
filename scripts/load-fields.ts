/*
 * Loads descriptions of listing fields from a JSON file into the database in
 * DATABASE_URL: `pnpm fields:load <file>`. The application may be running; it
 * uses them from the next page on. See docs/administration.md.
 */
import { readFile } from "node:fs/promises";
import { pool } from "../src/db";
import { FieldDefinitionError, loadFieldDefinitions } from "../src/lib/field-definitions";

const file = process.argv[2];
try {
  if (!file) throw new FieldDefinitionError("Name the file to load: pnpm fields:load <file>");
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, "utf8"));
  } catch (err) {
    throw new FieldDefinitionError(`${file} could not be read as JSON: ${(err as Error).message}`);
  }
  for (const { name, outcome } of await loadFieldDefinitions(raw)) console.log(`${name}: ${outcome}`);
} catch (err) {
  if (!(err instanceof FieldDefinitionError)) throw err;
  console.error(`Nothing was loaded. ${err.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
