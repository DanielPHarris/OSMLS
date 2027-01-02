/*
 * Monitoring (issue #40): the health checks, the record of each backup and
 * scheduled run, and reporting what is wrong by email, once when it begins,
 * once a day while it lasts, and once when it ends.
 *
 * Runs and conditions are recorded in the test database. The backups
 * themselves are of a scratch database with folders of its own. The mail
 * server is stood in for by a function.
 */
import { spawnSync } from "node:child_process";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as live } from "../src/app/api/health/live/route";
import { GET as ready } from "../src/app/api/health/ready/route";
import { eq } from "drizzle-orm";
import { db } from "../src/db";
import { jobRun, member, operatingCondition, savedSearch } from "../src/db/schema";
import { setAlertFrequency } from "../src/lib/alerts";
import { checkBackup, knownMigrations } from "../src/lib/backup";
import { NOT_PASSED_ON } from "../src/lib/backup-copy";
import { createListing, updateListing } from "../src/lib/listings";
import { MailError } from "../src/lib/mail";
import { createSavedSearch } from "../src/lib/saved-work";
import { DEFAULT_CRITERIA } from "../src/lib/search-criteria";
import type { Mail } from "../src/lib/mail";
import { getOperationsStatus, SCHEDULED_TASKS, ScheduledRunRefused, isReady, lastCompletedRun, openConditions, readiness, runBackup, runScheduled, type ScheduledTask } from "../src/lib/operations";

const HOUR = 60 * 60 * 1000;
const SCRATCH = `osmls_ops_${Date.now()}`;
const urlFor = (database: string) => {
  const u = new URL(process.env.DATABASE_URL!);
  u.pathname = `/${database}`;
  return u.toString();
};
const work = mkdtempSync(path.join(tmpdir(), "osmls-ops-"));
const target = { databaseUrl: urlFor(SCRATCH), mediaDir: path.join(work, "media"), backupDir: path.join(work, "backups") };
const OPS = "ops@osmls.example";
let admin: Client;
let envBefore: string | undefined;

const inbox = () => {
  const delivered: Mail[] = [];
  return { delivered, send: async (mail: Mail) => void delivered.push(mail) };
};
const backUp = (at: Date) => runBackup(target, { keep: 14, applicationVersion: "test", now: () => at });
// The scheduled command's reporting alone: its ordinary tasks belong to other tests.
const scheduled = (at: Date, send: (mail: Mail) => Promise<void>) => runScheduled({ now: at, send, tasks: [], mediaDir: target.mediaDir });
const open = async () => (await openConditions()).map((c) => c.Condition);

beforeAll(async () => {
  admin = new Client({ connectionString: urlFor("postgres") });
  await admin.connect();
  await admin.query(`create database ${SCRATCH}`);
  execFileSync("pnpm", ["exec", "tsx", "scripts/migrate.ts"], { env: { ...process.env, DATABASE_URL: target.databaseUrl, MEDIA_DIR: target.mediaDir } });
  envBefore = process.env.OPS_EMAIL;
  process.env.OPS_EMAIL = OPS;
}, 120_000);
afterAll(async () => {
  if (envBefore === undefined) delete process.env.OPS_EMAIL;
  else process.env.OPS_EMAIL = envBefore;
  await admin.query(`drop database if exists ${SCRATCH} with (force)`);
  await admin.end();
  rmSync(work, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.delete(jobRun);
  await db.delete(operatingCondition);
});

describe("the health checks", () => {
  it("say ok when the application can serve, and nothing more", async () => {
    expect(await live().json()).toEqual({ status: "ok" });
    const answer = await ready();
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ status: "ok" });
  });

  it("alive still says ok, and ready says not ok, when the database is unreachable", async () => {
    const real = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://osmls:osmls@127.0.0.1:9/unreachable";
    try {
      expect(await readiness()).toMatchObject({ database: false, schema: false });
      expect(live().status).toBe(200);
      const answer = await ready();
      expect(answer.status).toBe(503);
      expect(await answer.json()).toEqual({ status: "not ok" });
    } finally {
      process.env.DATABASE_URL = real;
    }
  });
});

describe("backups that stop succeeding", () => {
  it("are reported once when overdue, once a day after, and once when a backup succeeds again, and never fail readiness", async () => {
    const start = new Date();
    const after = (h: number) => new Date(start.getTime() + h * HOUR);
    const mail = inbox();

    // Everything working: a backup has succeeded, and an hour later nothing is wrong.
    await backUp(start);
    expect(await scheduled(after(1), mail.send)).toMatchObject({ outcome: "Succeeded", reports: { sent: 0, unsent: 0 } });
    expect(await open()).toEqual([]);
    expect(mail.delivered).toEqual([]);

    // No backup succeeds. Past the threshold it is overdue, and one email says so.
    await scheduled(after(25), mail.send);
    expect(await open()).toEqual([]);
    await scheduled(after(27), mail.send);
    expect(await open()).toEqual(["backup-overdue"]);
    expect(mail.delivered).toHaveLength(1);
    expect(mail.delivered[0]).toMatchObject({ to: OPS, subject: "OSMLS: Backup overdue" });
    // The application still serves: an overdue backup is not a reason to take it out of service.
    expect(isReady(await readiness())).toBe(true);

    // The next runs say nothing more, until a day has passed.
    await scheduled(after(28), mail.send);
    await scheduled(after(50), mail.send);
    expect(mail.delivered).toHaveLength(1);
    await scheduled(after(51), mail.send);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Backup overdue", "OSMLS: Backup overdue (still)"]);

    // A backup succeeds. The condition ends, and one email says so.
    await backUp(after(52));
    await scheduled(after(53), mail.send);
    expect(await open()).toEqual([]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Backup overdue", "OSMLS: Backup overdue (still)", "OSMLS: Backup overdue has ended"]);
    await scheduled(after(54), mail.send);
    expect(mail.delivered).toHaveLength(3);
  }, 180_000);
});

describe("the other conditions", () => {
  const start = new Date();
  const after = (h: number) => new Date(start.getTime() + h * HOUR);
  const withTasks = (at: Date, send: (mail: Mail) => Promise<void>, tasks: ScheduledTask[], media = target.mediaDir) => runScheduled({ now: at, send, tasks, mediaDir: media });
  const fine = (name: string): ScheduledTask => ({ name, run: async () => ({ detail: "done" }) });

  it("a backup that fails is recorded and reported, until one succeeds", async () => {
    const mail = inbox();
    await backUp(start);
    // The backup folder cannot be made: its parent is a file.
    const blocker = path.join(work, "a-file");
    writeFileSync(blocker, "");
    await expect(runBackup({ ...target, backupDir: path.join(blocker, "backups") }, { keep: 14, applicationVersion: "test", now: () => after(1) })).rejects.toThrow();
    expect(await lastCompletedRun("backup")).toMatchObject({ Outcome: "Failed", Tasks: [{ name: "Backup", outcome: "Failed" }] });

    await scheduled(after(2), mail.send);
    expect(await open()).toEqual(["backup-failed"]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Backup failed"]);
    await backUp(after(3));
    await scheduled(after(4), mail.send);
    expect(await open()).toEqual([]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Backup failed", "OSMLS: Backup failed has ended"]);
  }, 180_000);

  it("a task that does not finish is recorded and reported, and the other tasks still run", async () => {
    const mail = inbox();
    await backUp(start);
    const ran: string[] = [];
    const noting = (name: string): ScheduledTask => ({ name, run: async () => (ran.push(name), { detail: "done" }) });
    const breaking: ScheduledTask = { name: "Tidy expired links", run: async () => Promise.reject(new TypeError("with a member's address in it: someone@example.com")) };
    const run = await withTasks(after(1), mail.send, [noting("First"), breaking, noting("Last")]);
    expect(ran).toEqual(["First", "Last"]);
    expect(run.outcome).toBe("Failed");
    // The kind of error is kept, not its message, which can quote data.
    expect(run.tasks).toEqual([
      { name: "First", outcome: "Succeeded", detail: "done" },
      { name: "Tidy expired links", outcome: "Failed", detail: "TypeError" },
      { name: "Last", outcome: "Succeeded", detail: "done" },
    ]);
    expect((await lastCompletedRun("scheduled"))!.Tasks).toEqual(run.tasks);
    expect(await open()).toEqual(["scheduled-run-failed"]);
    expect(mail.delivered).toHaveLength(1);
    expect(mail.delivered[0].subject).toBe("OSMLS: Scheduled run failed");
    expect(mail.delivered[0].text).toContain("Did not finish: Tidy expired links.");
    expect(mail.delivered[0].text).not.toContain("someone@example.com");

    expect((await withTasks(after(2), mail.send, [fine("First"), fine("Tidy expired links")])).outcome).toBe("Succeeded");
    expect(await open()).toEqual([]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Scheduled run failed", "OSMLS: Scheduled run failed has ended"]);
  }, 180_000);

  it("alerts that were not sent fail the task and the run with their counts kept, and only a run that sends shows mail has recovered", async () => {
    const mail = inbox();
    await backUp(start);
    const alerts = (sent: number, failed: number): ScheduledTask => ({ name: "Send alerts", run: async () => ({ detail: JSON.stringify({ sent, refused: failed }), alerts: { sent, failed } }) });

    // Some sent and some not: the task and the run have failed, and the counts are on record.
    const mixed = await withTasks(after(1), mail.send, [alerts(2, 1), fine("Tidy expired links")]);
    expect(mixed.outcome).toBe("Failed");
    expect(mixed.tasks[0]).toEqual({ name: "Send alerts", outcome: "Failed", detail: '{"sent":2,"refused":1}' });
    // It is alerts that are failing; every task finished.
    expect(await open()).toEqual(["alerts-failing"]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Alerts failing"]);

    // A run with nothing to send says nothing about mail: the condition stays.
    expect((await withTasks(after(2), mail.send, [alerts(0, 0)])).outcome).toBe("Succeeded");
    expect(await open()).toEqual(["alerts-failing"]);
    // A run that sends, with none failing, ends it.
    await withTasks(after(3), mail.send, [alerts(1, 0)]);
    expect(await open()).toEqual([]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Alerts failing", "OSMLS: Alerts failing has ended"]);
  }, 180_000);

  it("the real alert task counts a refused send as a failure", async () => {
    const [owner] = await db.select().from(member).where(eq(member.MemberMlsId, "AG1001"));
    const city = `Opsville${Date.now()}`;
    const fields = { StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31", StreetNumber: "1", StreetName: "Ops Ave", City: city, StateOrProvince: "WA", PostalCode: "96562", BedroomsTotal: "3", BathroomsTotalInteger: "2" };
    const listing = await createListing(owner, fields);
    const saved = await createSavedSearch(owner, `Ops ${city}`, { ...DEFAULT_CRITERIA, city, statuses: [] });
    await setAlertFrequency(owner, saved.SavedSearchKey, "daily");
    await updateListing(owner, listing.ListingKey, { ...fields, ListPrice: "480000" });
    await backUp(start);
    const delivered: Mail[] = [];
    // The mail server refuses everything but the operations address.
    const send = async (m: Mail) => {
      if (m.to !== OPS) throw new MailError("no", new Error("refused"));
      delivered.push(m);
    };
    try {
      const run = await runScheduled({ now: after(25), send, tasks: [SCHEDULED_TASKS.find((t) => t.name === "Send alerts")!], mediaDir: target.mediaDir });
      expect(run.tasks[0]).toMatchObject({ name: "Send alerts", outcome: "Failed" });
      expect(JSON.parse(run.tasks[0].detail).refused).toBeGreaterThanOrEqual(1);
      expect(run.outcome).toBe("Failed");
      expect(await open()).toEqual(["alerts-failing"]);
      expect(delivered.map((m) => m.subject)).toEqual(["OSMLS: Alerts failing"]);
    } finally {
      await db.delete(savedSearch).where(eq(savedSearch.SavedSearchKey, saved.SavedSearchKey));
    }
  }, 180_000);

  it("a media folder that cannot be written to is reported, and readiness says not ok", async () => {
    const mail = inbox();
    await backUp(start);
    const blocker = path.join(work, "another-file");
    writeFileSync(blocker, "");
    const unwritable = path.join(blocker, "media");
    expect(isReady(await readiness({ mediaDir: unwritable }))).toBe(false);
    await withTasks(after(1), mail.send, [], unwritable);
    expect(await open()).toEqual(["media-not-writable"]);
    await withTasks(after(2), mail.send, []);
    expect(await open()).toEqual([]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Media folder not writable", "OSMLS: Media folder not writable has ended"]);
  }, 180_000);
});

describe("a copy of each backup, kept somewhere else", () => {
  const start = new Date();
  const after = (h: number) => new Date(start.getTime() + h * HOUR);
  // A folder standing for another machine, and the operator's two commands for it.
  const elsewhere = path.join(work, "elsewhere");
  const COPY = `cp -R "$OSMLS_BACKUP_DIR" "${elsewhere}/$OSMLS_BACKUP_NAME"`;
  const FETCH = `cp -R "${elsewhere}/$OSMLS_BACKUP_NAME/." "$OSMLS_FETCH_DIR"`;
  const set = (copy?: string, fetch?: string) => {
    for (const [name, value] of [["BACKUP_COPY_COMMAND", copy], ["BACKUP_FETCH_COMMAND", fetch]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  const leftBehind = () => readdirSync(target.backupDir).filter((entry) => entry.startsWith("incomplete-"));
  beforeEach(() => {
    rmSync(elsewhere, { recursive: true, force: true });
    mkdirSync(elsewhere, { recursive: true });
    set(COPY, FETCH);
  });
  afterEach(() => set());

  it("is made after a backup that succeeded, brought back, checked, and recorded apart from the backup", async () => {
    const { made, copy } = await backUp(start);
    expect(copy).toEqual({ outcome: "made", files: made.manifest.files.length });
    // It is where the command put it, and the check a restore makes passes on the copy itself.
    await checkBackup(path.join(elsewhere, made.name), { knownMigrations: await knownMigrations() });
    // What was brought back to be checked is gone again.
    expect(leftBehind()).toEqual([]);
    expect(await lastCompletedRun("backup")).toMatchObject({ Outcome: "Succeeded" });
    expect(await lastCompletedRun("copy")).toMatchObject({ Outcome: "Succeeded", Tasks: [{ name: "Copy", outcome: "Succeeded", detail: made.name }, { name: "Bring back and check", outcome: "Succeeded" }] });
    await scheduled(after(1), inbox().send);
    expect(await open()).toEqual([]);
  }, 180_000);

  it("is not attempted, and nothing is owed, where none is set up", async () => {
    set();
    const mail = inbox();
    expect((await backUp(start)).copy).toEqual({ outcome: "not set up" });
    expect(await lastCompletedRun("copy")).toBeNull();
    expect(readdirSync(elsewhere)).toEqual([]);
    await scheduled(after(1), mail.send);
    expect(await open()).toEqual([]);
    expect(mail.delivered).toEqual([]);
  }, 180_000);

  it("that fails is recorded and reported, and the backup it was of stands", async () => {
    const mail = inbox();
    set("exit 3", FETCH);
    const { made, copy } = await backUp(start);
    expect(copy).toEqual({ outcome: "failed", detail: "The copy command ended with an error (exit 3)." });
    // The backup is complete, is recorded as having succeeded, and can be restored.
    await checkBackup(made.dir, { knownMigrations: await knownMigrations() });
    expect(await lastCompletedRun("backup")).toMatchObject({ Outcome: "Succeeded" });
    expect(await lastCompletedRun("copy")).toMatchObject({ Outcome: "Failed", Tasks: [{ name: "Copy", outcome: "Failed", detail: "The copy command ended with an error (exit 3)." }] });

    await scheduled(after(1), mail.send);
    expect(await open()).toEqual(["copy-failed"]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Copy of the backup elsewhere failed"]);
    expect(mail.delivered[0].text).toContain("The copy command ended with an error (exit 3).");
    expect(mail.delivered[0].text).toContain("The backup itself is not affected.");

    // The next backup is copied and the copy is good. The condition ends, and one email says so.
    set(COPY, FETCH);
    expect((await backUp(after(2))).copy.outcome).toBe("made");
    await scheduled(after(3), mail.send);
    expect(await open()).toEqual([]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Copy of the backup elsewhere failed", "OSMLS: Copy of the backup elsewhere failed has ended"]);
  }, 180_000);

  it("whose command ended without an error, but which is not a whole backup where it was put, is caught", async () => {
    // The command reports success. The place it copied to has lost the database.
    set(`${COPY} && rm "${elsewhere}/$OSMLS_BACKUP_NAME/database.dump"`, FETCH);
    const { made, copy } = await backUp(start);
    expect(copy).toEqual({ outcome: "failed", detail: "The copy that was brought back is not a whole backup." });
    expect(await lastCompletedRun("copy")).toMatchObject({
      Outcome: "Failed",
      Tasks: [{ name: "Copy", outcome: "Succeeded" }, { name: "Bring back and check", outcome: "Failed", detail: "The copy that was brought back is not a whole backup." }],
    });
    // Nothing is left of what was brought back, and the backup itself is whole.
    expect(leftBehind()).toEqual([]);
    await checkBackup(made.dir, { knownMigrations: await knownMigrations() });
  }, 180_000);

  it("must be the backup that was just made: an older one brought back in its place is refused", async () => {
    const first = (await backUp(start)).made;
    // Whichever backup is asked for, this brings back the first.
    set(COPY, `cp -R "${elsewhere}/${first.name}/." "$OSMLS_FETCH_DIR"`);
    expect((await backUp(after(1))).copy).toEqual({ outcome: "failed", detail: "What was brought back is a whole backup, but not the one that was just made." });
  }, 180_000);

  it("needs both commands: with one alone nothing is run, and it is reported as a copy that failed", async () => {
    const mail = inbox();
    const ran = path.join(work, "the-copy-command-ran");
    set(`touch "${ran}"`, undefined);
    const { copy } = await backUp(start);
    expect(copy).toMatchObject({ outcome: "failed" });
    expect(copy.outcome === "failed" && copy.detail).toContain("Only one of BACKUP_COPY_COMMAND and BACKUP_FETCH_COMMAND is set.");
    expect(existsSync(ran)).toBe(false);
    await scheduled(after(1), mail.send);
    expect(await open()).toEqual(["copy-failed"]);
  }, 180_000);

  it("whose command does not end is stopped, with whatever it started, and has failed", async () => {
    const began = Date.now();
    set("sleep 60", FETCH);
    const { copy } = await runBackup(target, { keep: 14, applicationVersion: "test", now: () => start, copyLimit: 1500 });
    expect(copy).toMatchObject({ outcome: "failed" });
    expect(copy.outcome === "failed" && copy.detail).toMatch(/^The copy command had not ended after .* and was stopped\.$/);
    expect(Date.now() - began).toBeLessThan(45_000);
  }, 180_000);

  it("is run without the application's own secrets, in both commands, and each is told which backup", async () => {
    const [copySaw, fetchSaw] = [path.join(work, "what-the-copy-command-was-given"), path.join(work, "what-the-fetch-command-was-given")];
    set(`env > "${copySaw}" && ${COPY}`, `env > "${fetchSaw}" && ${FETCH}`);
    // Each secret is given a value of its own, so that one passed on under another name would still be found.
    const before = Object.fromEntries(NOT_PASSED_ON.map((name) => [name, process.env[name]]));
    const restore = () => {
      for (const name of NOT_PASSED_ON) {
        if (before[name] === undefined) delete process.env[name];
        else process.env[name] = before[name];
      }
    };
    // The test's own database address is among them, and the records are written through it: it is kept as it is.
    for (const name of NOT_PASSED_ON) if (name !== "DATABASE_URL") process.env[name] = `not-to-be-passed-on-${name}`;
    try {
      const { made, copy } = await backUp(start);
      expect(copy.outcome).toBe("made");
      for (const [saw, folder] of [[copySaw, `OSMLS_BACKUP_DIR=${made.dir}`], [fetchSaw, "OSMLS_FETCH_DIR="]] as const) {
        const given = readFileSync(saw, "utf8");
        expect(given).toContain(`OSMLS_BACKUP_NAME=${made.name}`);
        expect(given).toContain(folder);
        for (const name of NOT_PASSED_ON) expect(given).not.toMatch(new RegExp(`^${name}=`, "m"));
        expect(given).not.toContain("not-to-be-passed-on-");
        expect(given).not.toContain(process.env.DATABASE_URL!);
        // What the operator's own tool may need is still there.
        expect(given).toMatch(/^PATH=/m);
      }
      expect([...NOT_PASSED_ON].sort()).toEqual(["AI_API_KEY", "BETTER_AUTH_SECRET", "DATABASE_URL", "DEMO_PASSWORD", "OSMLS_DB_PASSWORD", "SMTP_URL", "TEST_DATABASE_URL"]);
    } finally {
      restore();
    }
  }, 180_000);

  it("is overdue when none has been shown to be good for too long, and stops being owed when the operator stops keeping copies", async () => {
    const mail = inbox();
    expect((await backUp(start)).copy.outcome).toBe("made");
    // Backups go on succeeding. Their copies do not.
    set("exit 1", FETCH);
    expect((await backUp(after(20))).copy.outcome).toBe("failed");
    await scheduled(after(21), mail.send);
    expect(await open()).toEqual(["copy-failed"]);
    await scheduled(after(25), mail.send);
    expect(await open()).toEqual(["copy-failed"]);
    // More than 26 hours since a copy was shown to be good. The backups themselves are not overdue.
    await scheduled(after(27), mail.send);
    expect((await open()).sort()).toEqual(["copy-failed", "copy-overdue"]);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Copy of the backup elsewhere failed", "OSMLS: Copy of the backup elsewhere overdue"]);

    // The operator takes the two commands away. No copy is owed, and each condition ends.
    set();
    await scheduled(after(28), mail.send);
    expect(await open()).toEqual([]);
    expect(mail.delivered.map((m) => m.subject).slice(2).sort()).toEqual(["OSMLS: Copy of the backup elsewhere failed has ended", "OSMLS: Copy of the backup elsewhere overdue has ended"]);
  }, 180_000);

  it("is shown on the status screen: whether one is set up, and when one was last good", async () => {
    const members = await db.select().from(member);
    const staff = { ...members.find((m) => m.MemberEmail === "morgan.ellis@osmls.example")!, MemberStatus: "Active", OsmlsCapabilities: ["settings"] };
    expect((await getOperationsStatus(staff))!.copy).toEqual({ setUp: "yes", last: null, lastSuccessful: null, overdue: false });
    await backUp(start);
    expect((await getOperationsStatus(staff, after(1)))!.copy).toMatchObject({ setUp: "yes", last: { Outcome: "Succeeded" }, lastSuccessful: { Outcome: "Succeeded" }, overdue: false });
    expect((await getOperationsStatus(staff, after(30)))!.copy).toMatchObject({ setUp: "yes", overdue: true });
    set(COPY, undefined);
    expect((await getOperationsStatus(staff, after(1)))!.copy.setUp).toBe("incomplete");
    set();
    expect((await getOperationsStatus(staff, after(30)))!.copy).toMatchObject({ setUp: "no", overdue: false });
  }, 180_000);
});

describe("what cannot be sent", () => {
  const start = new Date();
  const after = (h: number) => new Date(start.getTime() + h * HOUR);

  it("with the mail server down, the report stays owed and is sent by a later run", async () => {
    await backUp(start);
    const down = async () => Promise.reject(new MailError("no", new Error("down")));
    expect((await scheduled(after(27), down)).reports).toEqual({ sent: 0, unsent: 1 });
    expect((await openConditions())[0]).toMatchObject({ Condition: "backup-overdue", LastReportedAt: null });
    const mail = inbox();
    expect((await scheduled(after(28), mail.send)).reports).toEqual({ sent: 1, unsent: 0 });
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Backup overdue"]);
  }, 180_000);

  it("with no operations address, nothing is emailed and the condition is still recorded; one never reported ends silently", async () => {
    await backUp(start);
    const mail = inbox();
    delete process.env.OPS_EMAIL;
    try {
      await scheduled(after(27), mail.send);
      expect(await open()).toEqual(["backup-overdue"]);
      await backUp(after(28));
      await scheduled(after(29), mail.send);
      expect(await open()).toEqual([]);
    } finally {
      process.env.OPS_EMAIL = OPS;
    }
    // The address is set afterwards: nothing is owed for what began and ended unreported.
    await scheduled(after(30), mail.send);
    expect(mail.delivered).toEqual([]);
  }, 180_000);
});

describe("a run that does nothing", () => {
  const start = new Date();
  const after = (h: number) => new Date(start.getTime() + h * HOUR);

  it("because another is running is recorded as skipped, is not the latest run, and reports nothing", async () => {
    await backUp(start);
    const mail = inbox();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    const slow: ScheduledTask = { name: "Slow", run: async () => (started(), await held, { detail: "done" }) };
    // The first run is in the middle of its task when the second starts. A backup is overdue for both.
    const first = runScheduled({ now: after(27), send: mail.send, tasks: [slow], mediaDir: target.mediaDir });
    await running;
    const second = await runScheduled({ now: after(27.5), send: mail.send, tasks: [slow], mediaDir: target.mediaDir });
    expect(second).toEqual({ outcome: "Skipped", tasks: [], reports: { sent: 0, unsent: 0 } });
    expect(mail.delivered).toEqual([]);
    expect(await lastCompletedRun("scheduled")).toBeNull();
    release();
    expect((await first).outcome).toBe("Succeeded");

    expect((await db.select().from(jobRun).where(eq(jobRun.Job, "scheduled"))).map((r) => r.Outcome).sort()).toEqual(["Skipped", "Succeeded"]);
    expect((await lastCompletedRun("scheduled"))!.Outcome).toBe("Succeeded");
    // The condition was reported once, by the run that ran.
    expect(mail.delivered.map((m) => m.subject)).toEqual(["OSMLS: Backup overdue"]);
  }, 180_000);

  it("because the schema is another version's runs no task, records nothing and sends nothing", async () => {
    await backUp(start);
    // A copy of the migrations in which the last one differs: what a newer version of the application would hold.
    const folder = path.join(work, "other-migrations");
    cpSync("./drizzle", folder, { recursive: true });
    const journal = JSON.parse(readFileSync(path.join(folder, "meta", "_journal.json"), "utf8")) as { entries: { tag: string }[] };
    writeFileSync(path.join(folder, `${journal.entries.at(-1)!.tag}.sql`), "-- different\n", { flag: "a" });
    const mail = inbox();
    const ran: string[] = [];
    const before = (await db.select().from(jobRun)).length;
    const attempt = runScheduled({ now: after(27), send: mail.send, tasks: [{ name: "Any", run: async () => (ran.push("Any"), { detail: "" }) }], mediaDir: target.mediaDir, migrationsFolder: folder });
    await expect(attempt).rejects.toBeInstanceOf(ScheduledRunRefused);
    await expect(attempt).rejects.toMatchObject({ reason: "schema-version" });
    expect(ran).toEqual([]);
    expect((await db.select().from(jobRun)).length).toBe(before);
    expect(mail.delivered).toEqual([]);
    expect(isReady(await readiness({ migrationsFolder: folder }))).toBe(false);
    // The lock was given back: the next run proceeds.
    expect((await scheduled(after(1), mail.send)).outcome).toBe("Succeeded");
  }, 180_000);

  it("because the database is unavailable writes one error line, sends nothing and exits with an error", () => {
    const result = spawnSync("pnpm", ["exec", "tsx", "scripts/send-alerts.ts"], {
      env: { ...process.env, DATABASE_URL: "postgres://osmls:osmls@127.0.0.1:9/unreachable", OPS_EMAIL: OPS },
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    const lines = result.stderr.split("\n").filter((line) => line.startsWith("{"));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ level: "error", event: "scheduled-run-refused", reason: "database-unavailable" });
    expect(result.stdout).not.toContain("Reports:");
  }, 60_000);
});

describe("the status screen's data", () => {
  it("is for staff who manage settings and no one else", async () => {
    const members = await db.select().from(member);
    // The seeded administrator, taken as active whatever state other tests' accounts are in.
    const staff = { ...members.find((m) => m.MemberEmail === "morgan.ellis@osmls.example")!, MemberStatus: "Active", OsmlsCapabilities: ["settings"] };
    const agent = members.find((m) => m.MemberMlsId === "AG1001")!;
    expect(await getOperationsStatus(null)).toBeNull();
    expect(await getOperationsStatus(agent)).toBeNull();
    expect(await getOperationsStatus({ ...staff, OsmlsCapabilities: ["members", "staff"] })).toBeNull();
    expect(await getOperationsStatus({ ...staff, MemberStatus: "Inactive" })).toBeNull();

    // With nothing recorded, it says so: no run has completed, and that alone is not "backup overdue".
    const status = (await getOperationsStatus(staff))!;
    expect(status).toMatchObject({ scheduled: { last: null, overdue: true }, backup: { last: null, lastSuccessful: null, overdue: false }, conditions: [], reports: { address: true } });
    expect(isReady(status.readiness)).toBe(true);
  });
});
