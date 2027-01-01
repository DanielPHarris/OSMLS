/*
 * Checks a full export without changing anything: that every file it lists is
 * there and unaltered, and that each table's file holds the records and columns
 * its manifest says. It needs no database, so whoever is given an export can
 * check what they were given.
 *
 *   pnpm export:check ../osmls-export/export-20270101T010203Z-ab12cd
 */
import path from "node:path";
import { BackupError, hashFile, knownMigrations } from "../src/lib/backup";
import { checkExport, madeAtThisVersion } from "../src/lib/full-export";

const [dir] = process.argv.slice(2);
try {
  if (!dir) throw new BackupError("Name the export folder to check.");
  const known = await knownMigrations();
  const manifest = await checkExport(path.resolve(dir), { knownMigrations: known });
  const tables = Object.values(manifest.tables);
  console.log(`This export is whole: made ${manifest.createdAt}, ${tables.length} tables, ${tables.reduce((n, t) => n + t.records, 0)} records, ${manifest.files.length} files.`);
  console.log(`Its manifest's SHA-256 hash is ${await hashFile(path.join(path.resolve(dir), "manifest.json"))}. It should be the one printed when the export was made.`);
  if (!madeAtThisVersion(manifest, known)) console.log("It was made by another version of OSMLS, so it was checked against its own manifest and not against this version's list of what is exported.");
} catch (err) {
  if (!(err instanceof BackupError)) throw err;
  console.error(`Do not rely on this export. ${err.message}`);
  process.exitCode = 1;
}
