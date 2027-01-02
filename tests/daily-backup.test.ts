/*
 * The Docker Compose setup's daily backup (scripts/daily-backup.sh): each is due
 * a day after the last one began, however long that one took, and there is never
 * more than one at a time. Played here with a stand-in for `pnpm backup` and a
 * "day" of a few seconds.
 */
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const work = mkdtempSync(path.join(tmpdir(), "osmls-daily-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Runs the script for a while with a `pnpm` that only notes when it began and ended, and returns those moments in seconds. */
async function played(name: string, options: { day: number; backupTakes: number; watchFor: number }): Promise<{ began: number; ended: number }[]> {
  const bin = path.join(work, name);
  const log = path.join(work, `${name}.log`);
  writeFileSync(log, "");
  mkdirSync(bin);
  // Whole runs only are counted: a run still going when the watching stops has no end noted.
  writeFileSync(path.join(bin, "pnpm"), `#!/bin/sh\nbegan=$(node -e 'process.stdout.write(String(Date.now()/1000))')\nsleep ${options.backupTakes}\necho "$began $(node -e 'process.stdout.write(String(Date.now()/1000))')" >> "${log}"\n`);
  chmodSync(path.join(bin, "pnpm"), 0o755);
  const child = spawn("sh", ["scripts/daily-backup.sh", String(options.day)], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, stdio: "ignore", detached: true });
  await new Promise((done) => setTimeout(done, options.watchFor * 1000));
  try {
    process.kill(-child.pid!, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
  return readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => line.split(" ").map(Number)).map(([began, ended]) => ({ began, ended }));
}

// The two are played side by side: each only waits and watches.
describe.concurrent("the daily backup of the Docker Compose setup", () => {
  it("begins each backup a day after the last began, not a day after it ended", async () => {
    // A "day" of six seconds, and a backup that takes two of them.
    const runs = await played("short", { day: 6, backupTakes: 2, watchFor: 15.5 });
    expect(runs.length).toBeGreaterThanOrEqual(2);
    for (const [i, run] of runs.entries()) {
      if (i === 0) continue;
      // Six seconds from start to start, give or take the second the script counts in and a slow machine:
      // not the eight and more that waiting a whole day after the end would give.
      expect(run.began - runs[i - 1].began).toBeGreaterThan(4.9);
      expect(run.began - runs[i - 1].began).toBeLessThan(7.6);
      expect(run.began).toBeGreaterThanOrEqual(runs[i - 1].ended);
    }
  }, 40_000);

  it("follows a backup that took longer than a day with the next at once, and never runs two together", async () => {
    // A "day" of two seconds, and a backup that takes four.
    const runs = await played("overlong", { day: 2, backupTakes: 4, watchFor: 13.5 });
    expect(runs.length).toBeGreaterThanOrEqual(2);
    for (const [i, run] of runs.entries()) {
      if (i === 0) continue;
      expect(run.began).toBeGreaterThanOrEqual(runs[i - 1].ended);
      // At once: not after the two seconds more that waiting another day would take.
      expect(run.began - runs[i - 1].ended).toBeLessThan(1.5);
    }
  }, 40_000);
});
