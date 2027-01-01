import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { Client } from "pg";
import { BACKUP_LOCK, BackupError, appliedMigrations, copyReferencedFiles, hashFile, referencedFiles, tableCounts } from "./backup";
import { columnFacts, describeExport, type ColumnFacts } from "./full-export-description";
import { FULL_EXPORT, isExported } from "./rules/full-export";
import { EXPORT_NOTES, columnNote, describedByDataDictionary } from "./rules/full-export-notes";

/*
 * A full export: everything an MLS put into OSMLS, in files other software can
 * read, for an MLS that is leaving.
 *
 * It is not a backup, and OSMLS cannot restore one. A backup is for carrying on
 * with OSMLS: it holds the database as PostgreSQL's own dump, sign-in secrets
 * included. An export is for going elsewhere: each table is a CSV file, the
 * photos and documents are beside them, and what opens this installation and
 * nothing else is left out, by name and with the reason
 * (src/lib/rules/full-export.ts). Nothing schedules, keeps or prunes exports.
 *
 * It begins exactly as a backup does (src/lib/backup.ts), for the same reasons.
 * It holds the backup lock, so no file it is about to copy can be swept away.
 * It reads every table from one database snapshot, and copies the files that
 * snapshot refers to, so an export is a state the system was actually in while
 * the application stays in use. And it is complete or it does not exist: it is
 * written under a name that marks it incomplete, checked as whoever receives it
 * would check it, and only then given its final name.
 *
 * How a value is written. Every value is the text PostgreSQL itself gives for
 * it, so nothing is rounded or reformatted on the way: times are in UTC, yes
 * and no are `true` and `false`, a list is `{a,b}`, and fields an MLS added are
 * JSON.
 * A value is always inside quotation marks. Nothing at all between two commas
 * means the field was never filled in; an empty pair of quotation marks means
 * it was filled in and is empty.
 *
 * Every export describes itself (src/lib/full-export-description.ts): a
 * README.md for a person and the same facts in the manifest for a program, so
 * that it can be understood by someone who has never seen OSMLS.
 */

export const EXPORT_FORMAT = 1;

export type ExportManifest = {
  format: number;
  createdAt: string;
  application: { version: string };
  /** The migrations the database had applied, oldest first, by their content hash. */
  schema: { migrations: string[] };
  /** How many records every table of the database held in the snapshot, exported or not, counted apart from the writing of the files. */
  database: { tables: Record<string, number> };
  /**
   * Every exported table: what it is, its file and what the file holds, its columns in the order they are written,
   * what each column is, and any of its columns left out, each with the reason.
   */
  tables: Record<
    string,
    { about: string; file: string; records: number; bytes: number; sha256: string; columns: string[]; details: Record<string, ColumnFacts>; leftOutColumns: Record<string, string> }
  >;
  /** Every table left out altogether: how many records it held, and the reason. */
  leftOut: Record<string, { records: number; reason: string }>;
  /** Every photo and document the snapshot refers to, by its path under `files`. */
  files: { path: string; bytes: number; sha256: string }[];
  /** The export's own description, README.md, written from everything above: its size and hash, so that it is checked like every other file. */
  description: { file: string; bytes: number; sha256: string };
};

export class ExportError extends BackupError {}

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
/** "public.Property" as PostgreSQL is asked for it. */
const tableRef = (name: string) => name.split(".").map(ident).join(".");
/** The name a table goes by in an export: its own, since every exported table is one of the application's. */
const plainName = (name: string) => name.replace(/^public\./, "");

// ---- What the export has been told about ----

/**
 * Every table and column of the database that `FULL_EXPORT` does not name, and
 * everything it names that the database does not have. Empty when the two agree.
 */
export async function undecidedForExport(client: Client): Promise<string[]> {
  const { rows } = await client.query<{ t: string; c: string }>(`
    select c.table_schema || '.' || c.table_name as t, c.column_name as c
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema in ('public', 'drizzle') and t.table_type = 'BASE TABLE'
    order by 1, c.ordinal_position`);
  const inDatabase = new Map<string, Set<string>>();
  for (const row of rows) inDatabase.set(row.t, (inDatabase.get(row.t) ?? new Set()).add(row.c));
  const problems: string[] = [];
  for (const [table, columns] of inDatabase) {
    const entry = FULL_EXPORT[table];
    if (!entry) {
      problems.push(`the table ${table}`);
      continue;
    }
    // A table left out altogether has its columns named too: one added to it later may be something an MLS put in.
    const named = isExported(entry) ? [...entry.columns, ...Object.keys(entry.leftOut ?? {})] : entry.columnsLeftOut;
    for (const column of columns) if (!named.includes(column)) problems.push(`${table}.${column}`);
    for (const column of named) if (!columns.has(column)) problems.push(`${table}.${column}, which the database does not have`);
  }
  for (const table of Object.keys(FULL_EXPORT)) if (!inDatabase.has(table)) problems.push(`the table ${table}, which the database does not have`);
  return problems;
}

// ---- Writing and reading the files ----

/** One value as it is written: nothing at all for one never filled in, and otherwise always inside quotation marks. */
const cell = (value: string | null) => (value === null ? "" : `"${value.replaceAll('"', '""')}"`);
const line = (values: readonly (string | null)[]) => `${values.map(cell).join(",")}\n`;

/** Writes one table to a CSV file from the snapshot, a few thousand records at a time, and says what the file holds. */
async function writeTable(snapshot: Client, table: string, columns: readonly string[], file: string) {
  const key = (
    await snapshot.query<{ name: string }>(
      `select a.attname as name from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = $1::regclass and i.indisprimary order by array_position(i.indkey::int[], a.attnum::int)`,
      [tableRef(table)],
    )
  ).rows.map((r) => `t.${ident(r.name)}`);
  // In the order of the table's key, so that two exports of the same records are the same files. The key is named
  // as the table's own column (t.), not as the text written for it: a numbered key is in the order of its numbers.
  const order = key.length ? key.join(", ") : columns.map((_, i) => i + 1).join(", ");
  await snapshot.query(`declare osmls_export no scroll cursor for select ${columns.map((c) => `t.${ident(c)}::text`).join(", ")} from ${tableRef(table)} as t order by ${order}`);
  const handle = await open(file, "w");
  const hash = createHash("sha256");
  let bytes = 0;
  let records = 0;
  const put = async (text: string) => {
    const chunk = Buffer.from(text, "utf8");
    hash.update(chunk);
    bytes += chunk.length;
    await handle.write(chunk);
  };
  try {
    await put(line(columns));
    for (;;) {
      const { rows } = await snapshot.query<(string | null)[]>({ text: "fetch 2000 from osmls_export", rowMode: "array" });
      if (rows.length === 0) break;
      await put(rows.map(line).join(""));
      records += rows.length;
    }
  } finally {
    await handle.close();
  }
  await snapshot.query("close osmls_export");
  return { records, bytes, sha256: hash.digest("hex") };
}

/**
 * Reads one of an export's CSV files, record by record, and says how long the
 * file is and what its hash is. A value never filled in comes back as null, and
 * one filled in and empty as an empty text: the difference is whether the file
 * has quotation marks there. It knows nothing of PostgreSQL, so it reads an
 * export as other software would.
 */
export async function readCsv(file: string, onRecord: (values: (string | null)[]) => void): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash("sha256");
  const decoder = new StringDecoder("utf8");
  let bytes = 0;
  let values: (string | null)[] = [];
  let value = "";
  let quoted = false; // this value has had an opening quotation mark
  let open = false; // and it has not yet been closed
  let mayClose = false; // the last character was a quotation mark inside one: it closes the value unless another follows
  let begun = false; // something of a record has been read since the last line ended
  const endValue = () => {
    values.push(quoted ? value : value === "" ? null : value);
    value = "";
    quoted = false;
  };
  const endRecord = () => {
    endValue();
    onRecord(values);
    values = [];
    begun = false;
  };
  const take = (text: string) => {
    let i = 0;
    while (i < text.length) {
      if (mayClose) {
        mayClose = false;
        if (text[i] === '"') {
          value += '"';
          i++;
          continue;
        }
        open = false;
      }
      if (open) {
        const mark = text.indexOf('"', i);
        if (mark === -1) {
          value += text.slice(i);
          return;
        }
        value += text.slice(i, mark);
        mayClose = true;
        i = mark + 1;
        continue;
      }
      const ch = text[i++];
      if (ch === ",") {
        endValue();
        begun = true;
      } else if (ch === "\n") endRecord();
      else if (ch === '"' && !quoted && value === "") {
        quoted = true;
        open = true;
        begun = true;
      } else if (ch !== "\r") {
        value += ch;
        begun = true;
      }
    }
  };
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer);
    bytes += (chunk as Buffer).length;
    take(decoder.write(chunk as Buffer));
  }
  take(decoder.end());
  if (open && !mayClose) throw new ExportError(`${path.basename(file)} ends inside a value.`);
  if (begun) endRecord();
  return { bytes, sha256: hash.digest("hex") };
}

// ---- Taking an export ----

export type ExportTarget = { databaseUrl: string; mediaDir: string; exportDir: string };

/** Takes one export into a new folder under `exportDir` and returns it, or throws and leaves nothing. */
export async function takeExport(target: ExportTarget, options: { applicationVersion: string }): Promise<{ name: string; dir: string; manifest: ExportManifest }> {
  const createdAt = new Date();
  const stamp = createdAt.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const name = `export-${stamp}-${randomBytes(3).toString("hex")}`;
  const working = path.join(target.exportDir, `incomplete-${name}`);

  // As a backup does: one connection holds the lock throughout, another holds the snapshot.
  const lock = new Client({ connectionString: target.databaseUrl });
  const snapshot = new Client({ connectionString: target.databaseUrl });
  await lock.connect();
  await snapshot.connect();
  try {
    await lock.query(`select pg_advisory_lock(${BACKUP_LOCK})`);
    await snapshot.query("begin isolation level repeatable read read only");
    // Every value is written as PostgreSQL's own text for it, so how it writes them is fixed here and not left to the server's settings.
    await snapshot.query("set local timezone = 'UTC'; set local datestyle = 'ISO, YMD'; set local intervalstyle = 'iso_8601'; set local extra_float_digits = 1; set local bytea_output = 'hex'");

    const undecided = await undecidedForExport(snapshot);
    if (undecided.length) {
      throw new ExportError(
        `This version of OSMLS has not been told whether to export ${undecided.join("; ")}. Nothing was exported. If the database is from an older version, run pnpm db:migrate first.`,
      );
    }
    await mkdir(path.join(working, "tables"), { recursive: true });
    await mkdir(path.join(working, "files", "documents"), { recursive: true });

    // Counted by the database itself, from the same snapshot, so that what is written can be held against it.
    const inDatabase = await tableCounts(snapshot);
    // What each column is, as the database has it, to go into the export's own description.
    const facts = await columnFacts(snapshot);
    const tables: ExportManifest["tables"] = {};
    const leftOut: ExportManifest["leftOut"] = {};
    for (const [table, entry] of Object.entries(FULL_EXPORT)) {
      if (!isExported(entry)) {
        leftOut[table] = { records: inDatabase[table], reason: entry.leftOut };
        continue;
      }
      const file = path.join("tables", `${plainName(table)}.csv`);
      const written = await writeTable(snapshot, table, entry.columns, path.join(working, file));
      if (written.records !== inDatabase[table]) throw new ExportError(`${table} holds ${inDatabase[table]} records and ${written.records} were written. Nothing was exported.`);
      const name = plainName(table);
      const details = Object.fromEntries(
        entry.columns.map((column) => [
          column,
          { ...facts[name][column], ...(describedByDataDictionary(name, column) ? { dataDictionary: true as const } : {}), ...(columnNote(name, column) ? { means: columnNote(name, column) } : {}) },
        ]),
      );
      tables[name] = { about: EXPORT_NOTES[name]?.about ?? "", file, ...written, columns: [...entry.columns], details, leftOutColumns: { ...entry.leftOut } };
    }
    // Read from the same snapshot, so that the files copied are the ones these records refer to.
    const records = await referencedFiles(snapshot);
    const migrations = await appliedMigrations(snapshot);
    await snapshot.query("commit");

    const files = await copyReferencedFiles(records, target.mediaDir, path.join(working, "files"), "Nothing was exported.");
    const contents = { format: EXPORT_FORMAT, createdAt: createdAt.toISOString(), application: { version: options.applicationVersion }, schema: { migrations }, database: { tables: inDatabase }, tables, leftOut, files };
    // The description is written from what the export holds, and then listed with its size and hash like every other file.
    const readme = Buffer.from(describeExport(contents), "utf8");
    const manifest: ExportManifest = { ...contents, description: { file: "README.md", bytes: readme.length, sha256: createHash("sha256").update(readme).digest("hex") } };
    await writeFile(path.join(working, "README.md"), readme);
    await writeFile(path.join(working, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    // Checked as whoever receives it would check it, and only then given the name that makes it an export.
    await checkExport(working, { knownMigrations: migrations });
    const dir = path.join(target.exportDir, name);
    await rename(working, dir);
    return { name, dir, manifest };
  } catch (err) {
    await rm(working, { recursive: true, force: true });
    throw err;
  } finally {
    await snapshot.end().catch(() => {});
    await lock.end().catch(() => {});
  }
}

// ---- Checking an export ----

/** Whether an export was made at the database structure this version of OSMLS has, so that its contents can be held against this version's own list. */
export const madeAtThisVersion = (manifest: ExportManifest, knownMigrations: readonly string[]) => JSON.stringify(manifest.schema.migrations) === JSON.stringify(knownMigrations);

/** What an export's manifest says it holds that differs from what this version of OSMLS exports. Empty when they agree. */
function differsFromThisVersion(manifest: ExportManifest): string[] {
  const problems: string[] = [];
  const same = (a: readonly string[], b: readonly string[]) => JSON.stringify(a) === JSON.stringify(b);
  for (const [table, entry] of Object.entries(FULL_EXPORT)) {
    if (!isExported(entry)) {
      if (!manifest.leftOut[table]) problems.push(`${table} is not listed as left out`);
      continue;
    }
    const listed = manifest.tables[plainName(table)];
    if (!listed) problems.push(`the table ${plainName(table)} is not in it`);
    else if (!same(listed.columns, entry.columns) || !same(Object.keys(listed.leftOutColumns).sort(), Object.keys(entry.leftOut ?? {}).sort())) problems.push(`the columns of ${plainName(table)} are not the ones exported`);
  }
  for (const table of Object.keys(manifest.tables)) if (!FULL_EXPORT[`public.${table}`]) problems.push(`the table ${table} is not one that is exported`);
  for (const table of Object.keys(manifest.leftOut)) if (!FULL_EXPORT[table]) problems.push(`${table} is not one that is left out`);
  return problems;
}

/**
 * An export's manifest, after checking that everything it lists is there and
 * unaltered, that each table's file holds the records and columns the manifest
 * says, and that no table of the database has gone missing from it: every table
 * the database held is either there, with as many records as the database
 * counted, or named as left out. It reads only the export and needs no
 * database, so whoever is given an export can check what they were given.
 * Throws if it is not whole.
 *
 * `knownMigrations` is the database structure this version of OSMLS has. An
 * export made at that structure is also held against this version's own list
 * of what is exported (src/lib/rules/full-export.ts), so a table taken out of
 * both the folder and the manifest is still missed. One made by another version
 * is checked against its own manifest only.
 */
export async function checkExport(dir: string, options: { knownMigrations?: readonly string[] } = {}): Promise<ExportManifest> {
  let manifest: ExportManifest;
  try {
    manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
  } catch {
    throw new ExportError("This is not a complete export: it has no readable manifest.");
  }
  if (manifest.format !== EXPORT_FORMAT) throw new ExportError(`This export is in a format this version does not read (${manifest.format}).`);
  const altered = (relative: string) => new ExportError(`The export does not match its manifest: ${relative} is missing or has been altered.`);

  // The description is a file of the export like any other: there, and as it was written.
  const described = manifest.description;
  if (!described) throw new ExportError("This is not a complete export: its manifest does not list its description (README.md).");
  const readme = path.join(dir, described.file);
  if ((await stat(readme).then((s) => s.size, () => -1)) !== described.bytes || (await hashFile(readme)) !== described.sha256) throw altered(described.file);

  // Every table the database held is accounted for, and nothing is listed that the database did not hold.
  const held = manifest.database?.tables;
  if (!held) throw new ExportError("This is not a complete export: its manifest does not say what the database held.");
  for (const [table, records] of Object.entries(held)) {
    const listed = manifest.tables[plainName(table)] && table.startsWith("public.") ? manifest.tables[plainName(table)] : manifest.leftOut[table];
    if (!listed) throw new ExportError(`The export does not account for the table ${table}, which the database held: it is neither there nor named as left out.`);
    if (listed.records !== records) throw new ExportError(`The manifest lists ${listed.records} records for ${table}, and the database held ${records}.`);
  }
  for (const table of [...Object.keys(manifest.tables).map((t) => `public.${t}`), ...Object.keys(manifest.leftOut)]) {
    if (!(table in held)) throw new ExportError(`The manifest lists the table ${table}, which the database did not hold.`);
  }
  if (options.knownMigrations && madeAtThisVersion(manifest, options.knownMigrations)) {
    const differences = differsFromThisVersion(manifest);
    if (differences.length) throw new ExportError(`This export does not hold what this version of OSMLS exports: ${differences.join("; ")}.`);
  }

  for (const [table, expected] of Object.entries(manifest.tables)) {
    const file = path.join(dir, expected.file);
    if ((await stat(file).then((s) => s.size, () => -1)) !== expected.bytes) throw altered(expected.file);
    let header: (string | null)[] | null = null;
    let records = 0;
    let uneven = false;
    const read = await readCsv(file, (values) => {
      if (!header) header = values;
      else {
        records++;
        if (values.length !== expected.columns.length) uneven = true;
      }
    });
    if (read.sha256 !== expected.sha256) throw altered(expected.file);
    if (JSON.stringify(header) !== JSON.stringify(expected.columns)) throw new ExportError(`${expected.file} does not begin with the columns the manifest lists for ${table}.`);
    if (uneven || records !== expected.records) throw new ExportError(`${expected.file} does not hold the ${expected.records} records the manifest lists for ${table}.`);
  }
  for (const expected of manifest.files) {
    const relative = path.join("files", expected.path);
    const file = path.join(dir, relative);
    if ((await stat(file).then((s) => s.size, () => -1)) !== expected.bytes || (await hashFile(file)) !== expected.sha256) throw altered(relative);
  }
  return manifest;
}
