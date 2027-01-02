import { spawn } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";
import { BACKUP_LOCK, BackupError, checkBackup } from "./backup";

/*
 * A copy of each backup, kept somewhere else, made without anyone doing it.
 *
 * A backup on the same disk as the data is lost with it. OSMLS does not talk to
 * any storage service, and does not choose where the copy goes: the operator
 * gives it two commands, and it runs them after each backup that succeeded.
 *
 *   BACKUP_COPY_COMMAND   copies the backup to wherever it is to be kept
 *   BACKUP_FETCH_COMMAND  brings that copy back, into an empty folder
 *
 * The second is how the copy is known to be good. A copy command that ends
 * without an error shows only that the command ended: not that the place it
 * copied to now holds a backup that can be restored. So the copy is brought
 * back and checked exactly as `pnpm backup:check` checks a backup, and it must
 * be the very backup that was just made. Only then is the copy recorded as made.
 *
 * Each command is run by the shell, with the backup named in its environment:
 *
 *   OSMLS_BACKUP_NAME   the backup's name, such as backup-20261121T010203Z-ab12cd
 *   OSMLS_BACKUP_DIR    its folder (for the copy command)
 *   OSMLS_FETCH_DIR     the empty folder to fill (for the fetch command): when
 *                       the command ends it must hold what the backup's folder held
 */

export type CopyElsewhere = { copy: string; fetch: string };

/** What the operator has set: both commands, neither (null), or only one of them, which cannot be used. */
export function copyElsewhereSettings(env: NodeJS.ProcessEnv = process.env): CopyElsewhere | "incomplete" | null {
  const [copy, fetch] = [env.BACKUP_COPY_COMMAND?.trim() ?? "", env.BACKUP_FETCH_COMMAND?.trim() ?? ""];
  if (!copy && !fetch) return null;
  return copy && fetch ? { copy, fetch } : "incomplete";
}

/** Why a copy was not made. Its message is fit to record and to show: it names the step, and nothing the command printed. */
export class CopyError extends Error {
  constructor(
    message: string,
    /** Which of the two parts did not succeed. */
    public step: "copy" | "check",
  ) {
    super(message);
    this.name = "CopyError";
  }
}

/** The longest either command may run. One that has not ended by then is stopped, and the copy has failed. */
export const COPY_COMMAND_LIMIT = 12 * 60 * 60 * 1000;

/**
 * The application's own secrets. They are no business of a copying tool, and are kept out of what either
 * command is given: the secret that signs sessions, the database's address and password, the mail server's
 * address, which can hold a password, the key for the AI provider, and the demonstration's password. A
 * setting added later that holds a secret belongs in this list.
 */
export const NOT_PASSED_ON = ["BETTER_AUTH_SECRET", "DATABASE_URL", "TEST_DATABASE_URL", "OSMLS_DB_PASSWORD", "SMTP_URL", "AI_API_KEY", "DEMO_PASSWORD"] as const;

/** Runs one of the operator's commands. Its output goes where this process's goes, for the operator's log, and nowhere else. */
function run(command: string, given: Record<string, string>, limit: number): Promise<{ ended: "ok" } | { ended: "error"; code: number | null } | { ended: "stopped" }> {
  const env: NodeJS.ProcessEnv = { ...process.env, ...given };
  for (const name of NOT_PASSED_ON) delete env[name];
  return new Promise((resolve) => {
    // In a group of its own, so that stopping it stops whatever it started as well: the shell is not the tool.
    const child = spawn(command, { shell: true, env, stdio: ["ignore", "inherit", "inherit"], detached: true });
    let stopped = false;
    const timer = setTimeout(() => {
      stopped = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, limit);
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ ended: "error", code: null });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(stopped ? { ended: "stopped" } : code === 0 ? { ended: "ok" } : { ended: "error", code });
    });
  });
}

const failure = (what: string, result: { ended: "error"; code: number | null } | { ended: "stopped" }, limit: number) =>
  result.ended === "stopped" ? `${what} had not ended after ${limit >= 3_600_000 ? `${Math.round(limit / 3_600_000)} hours` : `${Math.round(limit / 1000)} seconds`} and was stopped.` : `${what} ended with an error${result.code === null ? "" : ` (exit ${result.code})`}.`;

/**
 * Copies one backup elsewhere and shows that the copy is good, or throws a
 * CopyError saying which part did not succeed. The backup itself is not touched
 * either way.
 *
 * It holds the backup lock throughout, as a backup does: the backup being
 * copied cannot be pruned meanwhile, and the folder the copy is brought back
 * into, which is named as an unfinished backup is, is cleared away by the next
 * pruning if this process dies.
 */
export async function copyBackupElsewhere(
  backup: { name: string; dir: string },
  settings: CopyElsewhere,
  options: { databaseUrl: string; backupDir: string; knownMigrations: readonly string[]; limit?: number },
): Promise<{ files: number }> {
  const limit = options.limit ?? COPY_COMMAND_LIMIT;
  const broughtBack = path.join(options.backupDir, `incomplete-copy-of-${backup.name}`);
  const lock = new Client({ connectionString: options.databaseUrl });
  await lock.connect();
  try {
    await lock.query(`select pg_advisory_lock(${BACKUP_LOCK})`);
    const copied = await run(settings.copy, { OSMLS_BACKUP_NAME: backup.name, OSMLS_BACKUP_DIR: backup.dir }, limit);
    if (copied.ended !== "ok") throw new CopyError(failure("The copy command", copied, limit), "copy");

    await rm(broughtBack, { recursive: true, force: true });
    await mkdir(broughtBack, { recursive: true });
    const fetched = await run(settings.fetch, { OSMLS_BACKUP_NAME: backup.name, OSMLS_FETCH_DIR: broughtBack }, limit);
    if (fetched.ended !== "ok") throw new CopyError(failure("The command that brings the copy back", fetched, limit), "check");
    let manifest;
    try {
      manifest = await checkBackup(broughtBack, { knownMigrations: options.knownMigrations });
    } catch (err) {
      if (!(err instanceof BackupError)) throw err;
      // What exactly is missing goes to the operator's log. The record says only that the copy is not whole.
      console.error(`The copy that was brought back is not a whole backup. ${err.message}`);
      throw new CopyError("The copy that was brought back is not a whole backup.", "check");
    }
    // A whole backup, but is it this one? An older copy brought back in its place would pass every check above.
    const [held, back] = await Promise.all([readFile(path.join(backup.dir, "manifest.json"), "utf8"), readFile(path.join(broughtBack, "manifest.json"), "utf8")]);
    if (held !== back) throw new CopyError("What was brought back is a whole backup, but not the one that was just made.", "check");
    return { files: manifest.files.length };
  } finally {
    await rm(broughtBack, { recursive: true, force: true }).catch(() => {});
    await lock.end().catch(() => {});
  }
}
