import type { Client } from "pg";
import type { ExportManifest } from "./full-export";
import { DATA_DICTIONARY_TABLES, describedByDataDictionary } from "./rules/full-export-notes";

/*
 * The description that travels inside every full export, so that someone who
 * has never seen OSMLS can understand one without this source code: what is in
 * the folder, how values are written, how records refer to one another, what
 * was left out and why, how to check it, and what every table and column is.
 *
 * It has two sources and no third. What a table or column means is written by
 * hand (src/lib/rules/full-export-notes.ts). What a column is (its type,
 * whether it must be filled in, whether it is the table's key, what it refers
 * to) is read from the database the export was made from, so it cannot drift
 * from it. Both are in the export's manifest, for a program; the README.md is
 * the same, for a person, written from the manifest alone.
 */

export type ColumnFacts = {
  /** The column's type, as PostgreSQL names it: text, uuid, numeric(14,2), text[], timestamp with time zone. */
  type: string;
  /** Whether the database insists the column is filled in. */
  required: boolean;
  /** Whether the column is, or is part of, what tells one record of the table from another. */
  key: boolean;
  /** The table and column whose record this column holds the key of, as "Member.MemberKey". */
  refersTo?: string;
  /** Present for a column named after the RESO Data Dictionary field of the same name, which means what that field means. */
  dataDictionary?: true;
  /** What the column is, in words. Absent for most columns the Data Dictionary describes. */
  means?: string;
};

/** The facts about every column of the application's tables, by table and then by column, as the database has them. */
export async function columnFacts(client: Client): Promise<Record<string, Record<string, Pick<ColumnFacts, "type" | "required" | "key" | "refersTo">>>> {
  const { rows } = await client.query<{ table: string; column: string; type: string; required: boolean; key: boolean; refers: string | null }>(`
    select c.relname as "table", a.attname as "column", format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as required,
      exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary and a.attnum = any(i.indkey)) as key,
      (select fc.relname || '.' || fa.attname from pg_constraint k
         join pg_class fc on fc.oid = k.confrelid
         join pg_attribute fa on fa.attrelid = k.confrelid and fa.attnum = k.confkey[1]
        where k.conrelid = c.oid and k.contype = 'f' and k.conkey = array[a.attnum] limit 1) as refers
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname = 'public' and c.relkind = 'r'
    order by c.relname, a.attnum`);
  const facts: Record<string, Record<string, Pick<ColumnFacts, "type" | "required" | "key" | "refersTo">>> = {};
  for (const row of rows) (facts[row.table] ??= {})[row.column] = { type: row.type, required: row.required, key: row.key, ...(row.refers ? { refersTo: row.refers } : {}) };
  return facts;
}

const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The README.md of an export: everything its manifest says, for a person. It is written before the manifest lists it, so it takes everything but that. */
export function describeExport(manifest: Omit<ExportManifest, "description">): string {
  const tables = Object.entries(manifest.tables);
  const records = tables.reduce((n, [, t]) => n + t.records, 0);
  const documents = manifest.files.filter((f) => f.path.startsWith("documents/")).length;
  const out: string[] = [];
  const say = (...lines: string[]) => void out.push(...lines, "");

  say("# An export of everything in this MLS");
  say(`Made ${manifest.createdAt} (UTC) by OSMLS ${manifest.application.version}.`);
  say(
    `This folder holds everything the MLS put into OSMLS, in files other software can read: ${count(tables.length, "table")} with ${count(records, "record")}, ${count(manifest.files.length - documents, "photo")} and ${count(documents, "document")}. It is for an MLS that is leaving OSMLS, or that wants its records in a form that does not need OSMLS to read them.`,
  );
  say("It is not a backup. OSMLS cannot restore it, and it leaves out what only opens the installation it came from (see \"What is left out\").");
  say("**It holds everything in the MLS, private and confidential details included, and it is not encrypted. Keep it as safe as the MLS itself.**");

  say("## What is in this folder");
  say(
    "| | |",
    "| --- | --- |",
    "| `README.md` | This description. |",
    "| `manifest.json` | The same facts for a program to read: every table, its file, its columns and what each is, how many records it holds, and the size and hash of every file. |",
    "| `tables/` | One CSV file for each table, named after the table. |",
    "| `files/` | The photos of listings and of drafts. |",
    "| `files/documents/` | The documents of listings. |",
  );

  say("## How the tables are written");
  say(
    "- Each file is CSV, in UTF-8. The first line names the columns, and each record follows. A line ends with a line feed.",
    "- **Every value is inside quotation marks.** A quotation mark inside a value is written twice. A value may run over several lines.",
    "- **Nothing at all between two commas means the field was never filled in.** An empty pair of quotation marks means it was filled in and is empty. Software that ignores quotation marks, a spreadsheet for one, sees both as empty; a reader that keeps the difference must be told to, as Python's `csv` module is with `QUOTE_NOTNULL` (Python 3.12 or later). PostgreSQL's `COPY ... WITH (FORMAT csv, HEADER)` reads these files as they are.",
    "- The records of a table are in the order of its key: a numbered key in the order of its numbers.",
    "- Each value is the text PostgreSQL itself gives for it, so nothing has been rounded or reformatted:",
  );
  say(
    "| Kind of column | How a value is written | Example |",
    "| --- | --- | --- |",
    "| `text` | As it is. | `\"12 Harbour Rd\"` |",
    "| `uuid` | A key, as 32 hexadecimal digits in five groups. | `\"0b5a8e5c-5d0e-4c57-9b5a-1f2f6a7d9c10\"` |",
    "| `integer`, `bigint` | A whole number. | `\"3\"` |",
    "| `numeric` | A decimal number, with exactly the decimal places the column keeps. Read it as a decimal, not as floating point. | `\"500000.00\"` |",
    "| `boolean` | `true` or `false`. | `\"true\"` |",
    "| `date` | Year, month and day. | `\"2026-12-31\"` |",
    "| `timestamp with time zone` | A date and time in UTC, as fine as a millionth of a second. Zeros at the end of the fraction are not written. | `\"2027-01-01 07:30:16.697+00\"` |",
    "| `timestamp without time zone` | A date and time in UTC, with no zone written. Only the table `user` has these; the sign-in library wrote them. | `\"2026-12-01 18:04:11.512\"` |",
    "| `text[]` | A list, in braces, with commas between its items. An item that holds a space, a comma or a quotation mark is itself in quotation marks, with a backslash before any quotation mark or backslash inside it. An empty list is `{}`. | `\"{Vacant,\"\"Call first\"\"}\"` |",
    "| `jsonb` | JSON. | `\"{\"\"GarageSpaces\"\": 2, \"\"PoolPrivateYN\"\": true}\"` |",
  );

  say("## How records refer to one another");
  say(
    "A column that refers to a record in another table holds that record's key. Each such column is marked in the tables below, under \"Refers to\". The ones most of the rest hang from:",
  );
  say(
    "- A listing (`Property`) names its agent in `ListAgentKey`, its office in `ListOfficeKey` and the brokerage that holds its agreement in `OsmlsBrokerageKey`.",
    "- A photo or document (`Media`) names its listing in `ResourceRecordKey`.",
    "- A history entry (`HistoryTransactional`) holds in `ResourceRecordKey` the key of the listing, member or office that changed. `ResourceName` says which kind it is, so the database does not tie this column to one table.",
    "- A member (`Member`) names their office in `OfficeKey` and their sign-in account in `OsmlsUserId`. An office names its brokerage in `OsmlsBrokerageKey`.",
    "- Fields the MLS added itself are described in `OsmlsFieldDefinition`, and a listing's answers to them are in `Property`, in `OsmlsLocalFields`.",
  );

  say("## The photos and documents");
  say(
    "The file of a photo is at `files/` followed by the name in its record's `OsmlsStoragePath`; the file of a document is at `files/documents/` followed by that name. The records are in `Media` for listings and in `OsmlsDraftPhoto` for drafts. `manifest.json` lists every file by its path under `files/`, with its size and hash.",
  );

  say("## What is left out, on purpose");
  say("What opens the installation this export came from, and is of no use anywhere else, is not in it. Members set a new password wherever their records go next.");
  say("| Left out | Records | Why |", "| --- | --- | --- |");
  out.pop();
  for (const [table, left] of Object.entries(manifest.leftOut)) out.push(`| The table \`${table.replace(/^public\./, "")}\` | ${left.records.toLocaleString("en-US")} | ${cell(left.reason)} |`);
  for (const [table, listed] of tables) for (const [column, reason] of Object.entries(listed.leftOutColumns)) out.push(`| The column \`${column}\` of \`${table}\` | | ${cell(reason)} |`);
  out.push("");
  say(
    "One thing is in the export that cannot be used without something that is not: the list of addresses that asked for no more email (`OsmlsMailBlock`) holds keyed hashes, and testing an address against it needs the installation's secret, which is in its settings file and never in an export.",
  );

  say("## How to check this export");
  say(
    "- **With OSMLS:** `pnpm export:check` followed by this folder. It reads only the folder and needs no database.",
    "- **Without OSMLS:** `manifest.json` gives, for each table's file, for each photo and document and for this README, its size in bytes and its SHA-256 hash; work them out again and compare. It gives the number of records in each table's file: count records, not lines, since a value may run over several lines. And under `database` it gives what the database itself counted in every table when the export was made, exported or not, so that each table is either there with that many records or named as left out.",
    "- **That the manifest is the one that was made:** everything above is checked against `manifest.json`, so a folder and its manifest changed together would still agree. The export command prints the SHA-256 hash of `manifest.json` when it finishes, and `pnpm export:check` prints it again. Ask whoever made the export for that hash, by some other route than the folder, and compare.",
  );

  say("## Where the names come from");
  say(
    `The tables ${DATA_DICTIONARY_TABLES.map((t) => `\`${t}\``).join(", ")} are named after resources of the RESO Data Dictionary 2.1. In them, a column whose name does not begin with \`Osmls\` is named after the Data Dictionary field of the same name and means what that field means; below it is marked "Data Dictionary" and not described again. Every other table, and every column beginning \`Osmls\`, is OSMLS's own. OSMLS is not certified by RESO, and none of this is a claim that it conforms to the Data Dictionary.`,
  );

  say("## The tables");
  for (const [table, listed] of tables) {
    say(`### ${table}`);
    say(`${listed.about} ${count(listed.records, "record")}, in \`${listed.file}\`.`);
    out.push("| Column | Kind | Must be filled in | Refers to | What it is |", "| --- | --- | --- | --- | --- |");
    for (const column of listed.columns) {
      const facts = listed.details[column];
      const means = [describedByDataDictionary(table, column) ? "Data Dictionary." : "", facts.means ?? ""].filter(Boolean).join(" ");
      out.push(`| \`${column}\`${facts.key ? " (key)" : ""} | \`${facts.type}\` | ${facts.required ? "Yes" : "No"} | ${facts.refersTo ? `\`${facts.refersTo}\`` : ""} | ${cell(means)} |`);
    }
    out.push("");
    const left = Object.entries(listed.leftOutColumns);
    if (left.length) say(`Left out of this table: ${left.map(([column, reason]) => `\`${column}\` (${reason.replace(/\.$/, "")})`).join("; ")}.`);
  }
  return `${out.join("\n").trimEnd()}\n`;
}
