/*
 * The full export, on everything the other browser tests have left behind: the
 * records, photos and documents a hundred or so tests made by using the
 * application as members and staff do. It is exported, checked, loaded into an
 * empty database and compared with the original, table by table.
 *
 * It runs last, so that it sees the most, and it fails if an exported table has
 * no record at all: a table nothing has written to is a table whose export
 * nothing has tried. A feature that adds a table needs a test that leaves a
 * record in it, or a record made here.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { checkExport, takeExport } from "../src/lib/full-export";
import { loadExport, tablesThatDiffer } from "../tests/full-export-round-trip";

const sourceUrl = process.env.TEST_DATABASE_URL!;
const LOADED = `osmls_export_e2e_${Date.now()}`;
const loadedUrl = (() => {
  const u = new URL(sourceUrl);
  u.pathname = `/${LOADED}`;
  return u.toString();
})();
const adminUrl = (() => {
  const u = new URL(sourceUrl);
  u.pathname = "/postgres";
  return u.toString();
})();
const work = mkdtempSync(path.join(tmpdir(), "osmls-export-e2e-"));
let db: Client;
let admin: Client;
let madeLink: string | null = null;
let madeUsage = false;

test.beforeAll(async () => {
  db = new Client({ connectionString: sourceUrl });
  admin = new Client({ connectionString: adminUrl });
  await db.connect();
  await admin.connect();
  // Two tables the other tests leave empty: each is given one record here, and it is taken away afterwards.
  if ((await db.query(`select 1 from "OsmlsRelistingLink" limit 1`)).rowCount === 0) {
    const { rows } = await db.query(`select "ListingKey" from "Property" order by "ListingId" limit 2`);
    await db.query(`insert into "OsmlsRelistingLink" ("ListingKey", "PredecessorKey") values ($1, $2)`, [rows[0].ListingKey, rows[1].ListingKey]);
    madeLink = rows[0].ListingKey;
  }
  if ((await db.query(`select 1 from "OsmlsAiUsage" limit 1`)).rowCount === 0) {
    await db.query(`insert into "OsmlsAiUsage" ("Month", "Checks", "Unanswered", "OverLimit", "InputTokens", "OutputTokens") values ('2001-01', 12, 1, 2, 5412, 228)`);
    madeUsage = true;
  }
  await admin.query(`create database ${LOADED}`);
});
test.afterAll(async () => {
  if (madeLink) await db.query(`delete from "OsmlsRelistingLink" where "ListingKey" = $1`, [madeLink]);
  if (madeUsage) await db.query(`delete from "OsmlsAiUsage" where "Month" = '2001-01'`);
  await db.end();
  await admin.query(`drop database if exists ${LOADED} with (force)`);
  await admin.end();
  rmSync(work, { recursive: true, force: true });
});

test("everything the other tests left behind comes out whole, and no exported table goes untried", async () => {
  test.setTimeout(240_000);
  const { dir, manifest } = await takeExport({ databaseUrl: sourceUrl, mediaDir: path.resolve("./data/test-media"), exportDir: work }, { applicationVersion: "e2e" });
  await checkExport(dir);

  const untried = Object.entries(manifest.tables).filter(([, t]) => t.records === 0).map(([name]) => name);
  expect(untried, "exported tables with no record in them").toEqual([]);
  expect(manifest.files.length).toBeGreaterThan(0);

  // An empty database of the same shape, filled from the export alone.
  execFileSync("pnpm", ["exec", "tsx", "scripts/migrate.ts"], { env: { ...process.env, DATABASE_URL: loadedUrl }, stdio: "pipe" });
  await loadExport(dir, manifest, loadedUrl);
  expect(await tablesThatDiffer(manifest, sourceUrl, loadedUrl)).toEqual([]);
});
