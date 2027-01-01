/*
 * Takes a full export: everything an MLS put into OSMLS, as CSV files with the
 * photos and documents beside them, for an MLS that is leaving. It is written
 * into a new folder under the folder named, is complete or does not exist, and
 * changes nothing in the installation, which stays in use meanwhile.
 *
 *   pnpm export:all ../osmls-export
 *
 * An export is not a backup: OSMLS cannot restore one, and it leaves out what
 * opens this installation and nothing else (src/lib/rules/full-export.ts).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { BackupError, hashFile } from "../src/lib/backup";
import { takeExport } from "../src/lib/full-export";

const [to] = process.argv.slice(2);
try {
  if (!to) throw new BackupError("Name the folder to export into.");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
  const applicationVersion = JSON.parse(readFileSync("package.json", "utf8")).version as string;
  const { dir, manifest } = await takeExport({ databaseUrl, mediaDir: path.resolve(process.env.MEDIA_DIR ?? "./data/media"), exportDir: path.resolve(to) }, { applicationVersion });
  const tables = Object.values(manifest.tables);
  console.log(`Export: ${dir} (${tables.length} tables, ${tables.reduce((n, t) => n + t.records, 0)} records, ${manifest.files.length} files).`);
  console.log(`Its manifest's SHA-256 hash is ${await hashFile(path.join(dir, "manifest.json"))}. Whoever receives the export can compare that with what pnpm export:check prints.`);
  console.log("It holds everything in your MLS, private details included, and is not encrypted: keep it as safe as the MLS itself.");
  console.log("Left out on purpose:");
  for (const [table, { records, reason }] of Object.entries(manifest.leftOut)) console.log(`  ${table} (${records} records). ${reason}`);
  for (const [table, { leftOutColumns }] of Object.entries(manifest.tables)) for (const [column, reason] of Object.entries(leftOutColumns)) console.log(`  ${table}.${column}. ${reason}`);
} catch (err) {
  if (!(err instanceof BackupError)) throw err;
  console.error(`No export was made. ${err.message}`);
  process.exitCode = 1;
}
