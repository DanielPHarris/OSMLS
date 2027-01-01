/*
 * The full export: that every table and column is either exported or left out
 * on purpose, that what is exported can be read by other software and loses
 * nothing, that what opens the installation is not in it, and that an export is
 * complete or does not exist.
 *
 * Like the restore drill, it has storage of its own: two scratch databases it
 * creates and drops, and temporary folders it removes. It never reads or writes
 * the test database's listings or the development media folder.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkExport, readCsv, takeExport, undecidedForExport, type ExportManifest } from "../src/lib/full-export";
import { FULL_EXPORT, isExported } from "../src/lib/rules/full-export";
import { EXPORT_NOTES, columnNote, describedByDataDictionary } from "../src/lib/rules/full-export-notes";
import { loadExport, tablesThatDiffer } from "./full-export-round-trip";

const run = Date.now();
const SOURCE = `osmls_export_source_${run}`;
const LOADED = `osmls_export_loaded_${run}`;
const urlFor = (database: string) => {
  const u = new URL(process.env.DATABASE_URL!);
  u.pathname = `/${database}`;
  return u.toString();
};
const work = mkdtempSync(path.join(tmpdir(), "osmls-export-"));
const mediaDir = path.join(work, "media");
const exportDir = path.join(work, "exports");
let admin: Client;
let source: Client;
let loaded: { listingKey: string; photos: string[]; documents: Record<string, string> };
let made: { name: string; dir: string; manifest: ExportManifest };

const app = (script: string, database: string, ...args: string[]) =>
  execFileSync("pnpm", ["exec", "tsx", script, ...args], { env: { ...process.env, DATABASE_URL: urlFor(database), MEDIA_DIR: mediaDir, SMTP_URL: "" }, encoding: "utf8" });
const step = (name: string) => JSON.parse(app("tests/drill-steps.ts", SOURCE, name).trim().split("\n").pop()!);
const target = () => ({ databaseUrl: urlFor(SOURCE), mediaDir, exportDir });
const exportsMade = () => (existsSync(exportDir) ? readdirSync(exportDir) : []);
const refusal = (run: Promise<unknown>) => run.then(() => "no refusal", (err: Error) => err.message);

/** What plain files are known to lose: line breaks, commas, quotation marks, accents, a tab, a backslash, and spaces at each end. */
const AWKWARD = 'Line one, with a comma; "double quotes" and \'single\'.\r\nLine two after a Windows line break.\nLine three: café, niño, Ærø, 東京, 🏡.\n\tA tab, a back\\slash, and the words NULL and \\N.\n  Two leading spaces and a trailing space. ';
/** Stand-ins for what opens the installation: the hash of a feed reader's key and of a client link's, a session's token, and a second step's secret and recovery codes. */
const SECRETS = ["reader-key-hash-7f3a", "client-link-hash-91bc", "session-token-55de", "second-step-secret-0a4e", "recovery-codes-c2f8"].map((s) => `${s}-${run}`);
const ADDED = { ExportTrial: 'He said "yes", twice;\nnew line, café 🏡', ExportNested: { a: [1, 2.5, null, true], b: "" } };

/** One record of an exported table, by the value of one of its columns, as the file holds it. */
async function recordOf(table: string, column: string, value: string): Promise<Record<string, string | null>> {
  const listed = made.manifest.tables[table];
  const records: (string | null)[][] = [];
  await readCsv(path.join(made.dir, listed.file), (values) => void records.push(values));
  const found = records.slice(1).find((r) => r[listed.columns.indexOf(column)] === value)!;
  return Object.fromEntries(listed.columns.map((c, i) => [c, found[i]]));
}

beforeAll(async () => {
  admin = new Client({ connectionString: urlFor("postgres") });
  await admin.connect();
  for (const name of [SOURCE, LOADED]) {
    await admin.query(`drop database if exists ${name} with (force)`);
    await admin.query(`create database ${name}`);
  }
  // An installation of its own, migrated and given the demo data; and an empty one of the same shape to load into.
  app("scripts/migrate.ts", SOURCE);
  app("scripts/seed.ts", SOURCE);
  app("scripts/migrate.ts", LOADED);
  // A listing with photos and documents, and a draft with a photo, made as a member would make them.
  loaded = step("load");
  step("draft");
  source = new Client({ connectionString: urlFor(SOURCE) });
  await source.connect();
  // The values plain files are known to lose, put straight into the database: what matters is whether what is stored survives.
  await source.query(
    `update "Property" set "PublicRemarks" = $2, "ShowingInstructions" = '', "ShowingContactName" = null, "UnitNumber" = 'NULL', "LockBoxLocation" = $3,
       "OsmlsLocalFields" = "OsmlsLocalFields" || $4::jsonb where "ListingKey" = $1`,
    [loaded.listingKey, AWKWARD, "\\N", JSON.stringify(ADDED)],
  );
  // A history entry holding the same text, a moment before midnight at the end of a year, Pacific time.
  await source.query(
    `insert into "HistoryTransactional" select (jsonb_populate_record(null::"HistoryTransactional", to_jsonb(h) || jsonb_build_object(
       'HistoryTransactionalKey', gen_random_uuid(), 'FieldName', 'PublicRemarks', 'PreviousValue', '', 'NewValue', $2::text, 'ChangeType', null,
       'ModificationTimestamp', '2026-12-31 23:59:59.999999-08'::timestamptz))).*
     from (select * from "HistoryTransactional" where "ResourceRecordKey" = $1 and "ChangedByMemberKey" is not null order by "OsmlsSequence" limit 1) h`,
    [loaded.listingKey, AWKWARD],
  );
  await source.query(`update "Member" set "MemberLastName" = $1, "MemberFullName" = $2 where "MemberMlsId" = 'AG1002'`, ['O\'Brien-Ñandú, "Jr."', 'Zoë O\'Brien-Ñandú, "Jr."']);
  // Records whose keys are left out of an export: a feed reader, a client link, an open session and a second step.
  await source.query(
    `with agent as (select "MemberKey" as key, "OsmlsUserId" as uid from "Member" where "MemberMlsId" = 'AG1001')
     , reader as (insert into "OsmlsDataConsumer" ("ConsumerName", "Feed", "OsmlsTokenHash", "CreatedByMemberKey") select 'Export trial reader', 'full', $2, key from agent)
     , link as (insert into "OsmlsShare" ("MemberKey", "OsmlsTokenHash", "ListingKey", "ExpirationTimestamp") select key, $3, $1, now() + interval '7 days' from agent)
     , opened as (insert into session (id, "expiresAt", token, "userId") select 'export-trial-session', now() + interval '7 days', $4, uid from agent)
     insert into "twoFactor" (id, secret, "backupCodes", "userId") select 'export-trial-second-step', $5, $6, uid from agent`,
    [loaded.listingKey, ...SECRETS],
  );
}, 180_000);

afterAll(async () => {
  await source?.end();
  for (const name of [SOURCE, LOADED]) await admin.query(`drop database if exists ${name} with (force)`);
  await admin.end();
  rmSync(work, { recursive: true, force: true });
});

describe("what is exported and what is left out", () => {
  it("is decided for every table and every column of the database", async () => {
    // A table or column added later is neither exported nor left out until it is named in src/lib/rules/full-export.ts.
    expect(await undecidedForExport(source)).toEqual([]);
  });

  it("leaves out a whole table or single columns only with a reason", () => {
    for (const [table, entry] of Object.entries(FULL_EXPORT)) {
      const reasons = isExported(entry) ? Object.values(entry.leftOut ?? {}) : [entry.leftOut];
      for (const reason of reasons) expect(reason.trim().length, table).toBeGreaterThan(10);
      if (isExported(entry)) expect(new Set(entry.columns).size, table).toBe(entry.columns.length);
    }
  });

  it("stops the export for a column nobody has decided on, and leaves nothing behind", async () => {
    await source.query(`alter table "Office" add column "Undecided" text`);
    try {
      expect(await refusal(takeExport(target(), { applicationVersion: "test" }))).toMatch(/has not been told whether to export public\.Office\.Undecided\. Nothing was exported/);
      expect(exportsMade()).toEqual([]);
    } finally {
      await source.query(`alter table "Office" drop column "Undecided"`);
    }
  });

  it("stops it for a new column on a table that is left out, too: it may hold something an MLS put in", async () => {
    await source.query(`alter table session add column "Undecided" text`);
    try {
      expect(await undecidedForExport(source)).toEqual(["public.session.Undecided"]);
      expect(await refusal(takeExport(target(), { applicationVersion: "test" }))).toMatch(/has not been told whether to export public\.session\.Undecided\. Nothing was exported/);
      expect(exportsMade()).toEqual([]);
    } finally {
      await source.query(`alter table session drop column "Undecided"`);
    }
  });
});

describe("an export", () => {
  it("holds every record of every exported table, and says how many records it left out and why", async () => {
    made = await takeExport(target(), { applicationVersion: "test" });
    expect(exportsMade()).toEqual([made.name]);
    const count = async (table: string) => Number((await source.query(`select count(*) as n from ${table}`)).rows[0].n);
    for (const [table, listed] of Object.entries(made.manifest.tables)) expect(listed.records, table).toBe(await count(`"${table}"`));
    expect(Object.keys(made.manifest.leftOut).sort()).toEqual(["drizzle.__drizzle_migrations", "public.account", "public.passkey", "public.session", "public.twoFactor", "public.verification"]);
    for (const [table, left] of Object.entries(made.manifest.leftOut)) expect(left.records, table).toBe(await count(table.split(".").map((p) => `"${p}"`).join(".")));
    // The manifest also says what the database itself counted in every table, exported or not, apart from the writing of the files.
    const everyTable = (await source.query(`select table_schema || '.' || table_name as t from information_schema.tables where table_schema in ('public', 'drizzle') and table_type = 'BASE TABLE'`)).rows.map((r) => r.t as string);
    expect(Object.keys(made.manifest.database.tables).sort()).toEqual(everyTable.sort());
    for (const table of everyTable) expect(made.manifest.database.tables[table], table).toBe(await count(table.split(".").map((p) => `"${p}"`).join(".")));
    // The seeded members have passwords, and the demo data is not empty.
    expect(made.manifest.leftOut["public.account"].records).toBeGreaterThan(0);
    expect(made.manifest.tables.Property.records).toBeGreaterThan(0);
    expect(made.manifest.tables.OsmlsShare.leftOutColumns).toEqual({ OsmlsTokenHash: expect.any(String) });
  });

  it("holds the photos and documents the records refer to, draft photos among them", async () => {
    // Two photos and three documents on the listing, and one photo on the draft.
    expect(made.manifest.files.length).toBe(6);
    expect(made.manifest.files.filter((f) => f.path.startsWith("documents/")).length).toBe(3);
    for (const file of made.manifest.files) expect(readFileSync(path.join(made.dir, "files", file.path)).equals(readFileSync(path.join(mediaDir, file.path))), file.path).toBe(true);
  });

  it("holds nothing that opens the installation", async () => {
    const everything = Object.values(made.manifest.tables).map((t) => readFileSync(path.join(made.dir, t.file), "utf8")).join("\n") + readFileSync(path.join(made.dir, "manifest.json"), "utf8");
    const passwords = (await source.query(`select password as s from account where password is not null`)).rows.map((r) => r.s as string);
    expect(passwords.length).toBeGreaterThan(0);
    for (const secret of [...passwords, ...SECRETS]) expect(everything.includes(secret), secret.slice(0, 12)).toBe(false);
    // The records themselves are there, without their keys.
    expect((await recordOf("OsmlsDataConsumer", "ConsumerName", "Export trial reader")).Feed).toBe("full");
    expect(made.manifest.tables.OsmlsShare.records).toBe(1);
    for (const name of ["account", "session", "twoFactor", "passkey", "verification"]) expect(existsSync(path.join(made.dir, "tables", `${name}.csv`))).toBe(false);
  });

  it("writes the records of a table in the order of its key, a numbered key in the order of its numbers", async () => {
    // The feed's log has a numbered key and more than ten records, so text order (1, 10, 11, 2) would show.
    const listed = made.manifest.tables.OsmlsEntityEvent;
    const keys: number[] = [];
    await readCsv(path.join(made.dir, listed.file), (values) => void keys.push(Number(values[listed.columns.indexOf("OsmlsEventKey")])));
    keys.shift();
    expect(keys.length).toBeGreaterThan(10);
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
  });

  it("gives back awkward values exactly, and tells a field never filled in from one that was emptied", async () => {
    const listing = await recordOf("Property", "ListingKey", loaded.listingKey);
    expect(listing.PublicRemarks).toBe(AWKWARD);
    expect(listing.ShowingInstructions).toBe("");
    expect(listing.ShowingContactName).toBeNull();
    expect(listing.UnitNumber).toBe("NULL");
    expect(listing.LockBoxLocation).toBe("\\N");
    expect(JSON.parse(listing.OsmlsLocalFields!)).toMatchObject(ADDED);
    expect(listing.ListPrice).toBe("500000.00");
    const entry = await recordOf("HistoryTransactional", "NewValue", AWKWARD);
    expect(entry.PreviousValue).toBe("");
    // Times are in UTC: a moment before midnight on the Pacific coast is nearly eight in the morning.
    expect(entry.ModificationTimestamp).toBe("2027-01-01 07:59:59.999999+00");
    expect((await recordOf("Member", "MemberMlsId", "AG1002")).MemberFullName).toBe('Zoë O\'Brien-Ñandú, "Jr."');
  });

  it("loses nothing: loaded into an empty database, every exported table is exactly as it was", async () => {
    await loadExport(made.dir, made.manifest, urlFor(LOADED));
    expect(await tablesThatDiffer(made.manifest, urlFor(SOURCE), urlFor(LOADED))).toEqual([]);
    // And that comparison does notice a loss: an emptied field that came back as never filled in.
    const copy = new Client({ connectionString: urlFor(LOADED) });
    await copy.connect();
    try {
      await copy.query("set session_replication_role = replica");
      await copy.query(`update "Property" set "ShowingInstructions" = null where "ListingKey" = $1`, [loaded.listingKey]);
    } finally {
      await copy.end();
    }
    expect((await tablesThatDiffer(made.manifest, urlFor(SOURCE), urlFor(LOADED))).map((line) => line.split(":")[0])).toEqual(["Property"]);
  }, 60_000);
});

describe("the description inside an export", () => {
  it("has words for every exported table, and for every column the Data Dictionary does not describe", () => {
    // A table or column added later has no words until they are written in src/lib/rules/full-export-notes.ts.
    const wordless: string[] = [];
    const notExported: string[] = [];
    for (const [name, entry] of Object.entries(FULL_EXPORT)) {
      if (!isExported(entry)) continue;
      const table = name.replace(/^public\./, "");
      if (!EXPORT_NOTES[table]?.about.trim()) wordless.push(`the table ${table}`);
      for (const column of entry.columns) if (!describedByDataDictionary(table, column) && !columnNote(table, column)?.trim()) wordless.push(`${table}.${column}`);
      for (const column of Object.keys(EXPORT_NOTES[table]?.columns ?? {})) if (!entry.columns.includes(column)) notExported.push(`${table}.${column}`);
    }
    for (const table of Object.keys(EXPORT_NOTES)) if (!FULL_EXPORT[`public.${table}`]) notExported.push(`the table ${table}`);
    expect(wordless).toEqual([]);
    expect(notExported).toEqual([]);
  });

  it("says in the manifest what each column is, as the database has it", () => {
    const { Property, Media, OsmlsCollectionListing } = made.manifest.tables;
    expect(Property.details.ListingKey).toMatchObject({ type: "uuid", required: true, key: true });
    expect(Property.details.ListPrice).toEqual({ type: "numeric(14,2)", required: true, key: false, dataDictionary: true });
    expect(Property.details.OsmlsSeenBy.dataDictionary).toBeUndefined();
    expect(Property.details.ClosePrice.required).toBe(false);
    expect(Property.details.ListAgentKey.refersTo).toBe("Member.MemberKey");
    expect(Property.details.ShowingRequirements.type).toBe("text[]");
    expect(Property.details.OsmlsLocalFields).toMatchObject({ type: "jsonb", means: expect.stringContaining("fields this MLS added itself") });
    expect(Property.details.ModificationTimestamp.type).toBe("timestamp with time zone");
    expect(Media.details.ResourceRecordKey.refersTo).toBe("Property.ListingKey");
    // A key of two columns.
    expect([OsmlsCollectionListing.details.CollectionKey.key, OsmlsCollectionListing.details.ListingKey.key, OsmlsCollectionListing.details.AddedTimestamp.key]).toEqual([true, true, false]);
    for (const [table, listed] of Object.entries(made.manifest.tables)) {
      expect(listed.about.length, table).toBeGreaterThan(10);
      expect(Object.keys(listed.details), table).toEqual(listed.columns);
      for (const column of listed.columns) expect(listed.details[column].type, `${table}.${column}`).toBeTruthy();
    }
  });

  it("has a README that names every table, every column and everything left out, and says how values are written and how to check", () => {
    const readme = readFileSync(path.join(made.dir, "README.md"), "utf8");
    for (const [table, listed] of Object.entries(made.manifest.tables)) {
      const from = readme.indexOf(`### ${table}\n`);
      expect(from, table).toBeGreaterThan(-1);
      const next = readme.indexOf("\n### ", from + 1);
      const section = readme.slice(from, next === -1 ? undefined : next);
      expect(section, table).toContain(listed.about);
      expect(section, table).toContain(`in \`${listed.file}\``);
      for (const column of listed.columns) expect(section, `${table}.${column}`).toContain(`| \`${column}\``);
      for (const [column, reason] of Object.entries(listed.leftOutColumns)) {
        expect(section, `${table}.${column}`).toContain(`\`${column}\``);
        expect(readme, `${table}.${column}`).toContain(reason);
      }
    }
    for (const [table, left] of Object.entries(made.manifest.leftOut)) {
      expect(readme, table).toContain(`The table \`${table.replace(/^public\./, "")}\` | ${left.records.toLocaleString("en-US")} | ${left.reason}`);
    }
    // A column OSMLS added to a Data Dictionary table has its own words; one the Data Dictionary describes says so.
    expect(readme).toMatch(/\| `OsmlsSeenBy` \| `text` \| Yes \|  \| Who sees the listing/);
    expect(readme).toMatch(/\| `City` \| `text` \| Yes \|  \| Data Dictionary\. \|/);
    expect(readme).toMatch(/\| `ListAgentKey` \| `uuid` \| Yes \| `Member\.MemberKey` \|/);
    // What a first reader of an export could not work out from it, and now can.
    expect(readme).toContain("Private: all MLS members");
    expect(readme).toContain("a numbered key in the order of its numbers");
    expect(readme).toContain("a price may have no decimal places");
    for (const said of ["Every value is inside quotation marks", "Nothing at all between two commas means the field was never filled in", "pnpm export:check", "SHA-256", "not encrypted", "OSMLS is not certified by RESO"]) {
      expect(readme, said).toContain(said);
    }
  });
});

describe("checking an export", () => {
  /** What the check says of a copy of the export after something is done to it. `asThisVersion` holds it against this version's own list as well. */
  const damaged = (change: (dir: string) => void, asThisVersion = false) => {
    const dir = path.join(work, `damaged-${Math.random().toString(36).slice(2)}`);
    cpSync(made.dir, dir, { recursive: true });
    change(dir);
    return refusal(checkExport(dir, asThisVersion ? { knownMigrations: made.manifest.schema.migrations } : {}));
  };
  const editManifest = (dir: string, change: (manifest: ExportManifest) => void) => {
    const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as ExportManifest;
    change(manifest);
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  };

  it("passes one that is as it was made, and needs no database to say so", async () => {
    expect((await checkExport(made.dir)).createdAt).toBe(made.manifest.createdAt);
  });

  it("notices a changed value, a missing photo, a missing record and a missing manifest", async () => {
    expect(
      await damaged((dir) => {
        const file = path.join(dir, "tables", "Property.csv");
        writeFileSync(file, readFileSync(file, "utf8").replace("500000.00", "500000.01"));
      }),
    ).toMatch(/tables\/Property\.csv is missing or has been altered/);
    expect(await damaged((dir) => rmSync(path.join(dir, "files", made.manifest.files[0].path)))).toMatch(/is missing or has been altered/);
    // A manifest that claims one record more than the file holds: the hash still matches, and the count does not.
    expect(
      await damaged((dir) =>
        editManifest(dir, (manifest) => {
          manifest.tables.Office.records++;
          manifest.database.tables["public.Office"]++;
        }),
      ),
    ).toMatch(/does not hold the \d+ records the manifest lists for Office/);
    // And one whose count of what was written is not what the database itself counted.
    expect(await damaged((dir) => editManifest(dir, (manifest) => void manifest.database.tables["public.Office"]++))).toMatch(/The manifest lists \d+ records for public\.Office, and the database held \d+/);
    expect(await damaged((dir) => rmSync(path.join(dir, "manifest.json")))).toMatch(/not a complete export/);
    // The description is checked like every other file: gone, or replaced by something else, it is noticed.
    expect(await damaged((dir) => rmSync(path.join(dir, "README.md")))).toMatch(/README\.md is missing or has been altered/);
    expect(await damaged((dir) => writeFileSync(path.join(dir, "README.md"), "x"))).toMatch(/README\.md is missing or has been altered/);
    expect(
      await damaged((dir) => {
        const file = path.join(dir, "README.md");
        writeFileSync(file, readFileSync(file, "utf8").replace("not encrypted", "now encrypted"));
      }),
    ).toMatch(/README\.md is missing or has been altered/);
    expect(await damaged((dir) => editManifest(dir, (manifest) => void delete (manifest as Partial<ExportManifest>).description))).toMatch(/does not list its description/);
  });

  it("lists the description in the manifest with the size and hash of the file that was written", () => {
    const readme = readFileSync(path.join(made.dir, "README.md"));
    expect(made.manifest.description).toEqual({ file: "README.md", bytes: readme.length, sha256: createHash("sha256").update(readme).digest("hex") });
  });

  it("notices a table gone altogether, its file and its line in the manifest both, whether or not it held any records", async () => {
    const empty = Object.entries(made.manifest.tables).find(([, t]) => t.records === 0)![0];
    for (const table of ["Property", empty]) {
      const gone = (dir: string) => {
        rmSync(path.join(dir, "tables", `${table}.csv`));
        editManifest(dir, (manifest) => void delete manifest.tables[table]);
      };
      // The manifest still says the database held it.
      expect(await damaged(gone), table).toMatch(new RegExp(`does not account for the table public\\.${table}, which the database held`));
      // Even with every mention of it taken out, an export made by this version is held against this version's own list.
      const goneWithoutTrace = (dir: string) => {
        gone(dir);
        editManifest(dir, (manifest) => void delete manifest.database.tables[`public.${table}`]);
      };
      expect(await damaged(goneWithoutTrace, true), table).toMatch(new RegExp(`does not hold what this version of OSMLS exports: the table ${table} is not in it`));
    }
    // A table that is left out cannot quietly stop being named, either.
    expect(await damaged((dir) => editManifest(dir, (manifest) => void delete manifest.leftOut["public.session"]))).toMatch(/does not account for the table public\.session/);
  });
});

describe("an export that cannot be completed", () => {
  it("leaves nothing behind, and the one made before it is untouched", async () => {
    const file = path.join(mediaDir, made.manifest.files[0].path);
    renameSync(file, `${file}.gone`);
    try {
      expect(await refusal(takeExport(target(), { applicationVersion: "test" }))).toMatch(/A file a record refers to is missing: .* Nothing was exported\./);
    } finally {
      renameSync(`${file}.gone`, file);
    }
    expect(exportsMade()).toEqual([made.name]);
    await checkExport(made.dir);
  });
});
