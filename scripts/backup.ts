/*
 * Takes one backup of the database and the photo and document files together,
 * then deletes backups beyond the number kept and files no record refers to
 * any more. If the backup fails, nothing is pruned and nothing is swept, and
 * the command exits with an error.
 *
 *   BACKUP_DIR   where backups are written (default ./data/backups)
 *   BACKUP_KEEP  how many complete backups to keep (default 14)
 *
 * With BACKUP_COPY_COMMAND and BACKUP_FETCH_COMMAND set, the backup is then
 * copied to wherever the operator keeps copies, brought back, and checked
 * (src/lib/backup-copy.ts). A copy that fails leaves the backup as it is, and
 * the command exits with an error so that whatever runs it can tell.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { pool } from "../src/db";
import { runBackup } from "../src/lib/operations";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
const target = {
  databaseUrl,
  mediaDir: path.resolve(process.env.MEDIA_DIR ?? "./data/media"),
  backupDir: path.resolve(process.env.BACKUP_DIR ?? "./data/backups"),
};
const keep = Number(process.env.BACKUP_KEEP ?? 14);
const applicationVersion = JSON.parse(readFileSync("package.json", "utf8")).version as string;

// How the run ended is recorded either way, so that a failure can be reported.
try {
  const { made, pruned, swept, copy } = await runBackup(target, { keep, applicationVersion });
  console.log(`Backup: ${made.dir} (${made.manifest.files.length} files, ${Object.values(made.manifest.tables).reduce((a, b) => a + b, 0)} records).`);
  console.log(`Backups: ${pruned.deleted.length} older than the last ${keep} deleted.`);
  console.log(swept.skipped ? `Files: ${swept.skipped}` : `Files: ${swept.deleted.length} that no record refers to deleted.`);
  if (copy.outcome === "made") console.log(`Copy elsewhere: made, brought back and checked (${copy.files} files, and the same backup).`);
  else if (copy.outcome === "not set up") console.log("Copy elsewhere: none is set up, so this backup is only on this machine.");
  else {
    console.error(`Copy elsewhere: FAILED. ${copy.detail} The backup above is complete and is not affected.`);
    process.exitCode = 1;
  }
} finally {
  await pool.end().catch(() => {});
}
