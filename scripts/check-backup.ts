/*
 * Checks a backup without changing anything: that every file it lists is there
 * and unaltered, and that this version of OSMLS can restore it. For running
 * before anything is deleted to make room for a restore. It needs no database.
 *
 *   pnpm backup:check ./data/backups/backup-20261121T010203Z-ab12cd
 */
import path from "node:path";
import { BackupError, checkBackup, knownMigrations } from "../src/lib/backup";

const [dir] = process.argv.slice(2);
try {
  if (!dir) throw new BackupError("Name the backup folder to check.");
  const manifest = await checkBackup(path.resolve(dir), { knownMigrations: await knownMigrations() });
  const records = Object.values(manifest.tables).reduce((a, b) => a + b, 0);
  console.log(`This backup is whole and this version can restore it: made ${manifest.createdAt}, ${manifest.files.length} files, ${records} records.`);
} catch (err) {
  if (!(err instanceof BackupError)) throw err;
  console.error(`Do not rely on this backup. ${err.message}`);
  process.exitCode = 1;
}
