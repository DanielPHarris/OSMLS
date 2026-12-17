/*
 * Starting an installation from nothing: the first administrator is made once,
 * by the operator, and nothing from the demonstration is there.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { hasInventedPeople, isDeclaredDemonstration, settingsToFix } from "../src/lib/installation";
import { mapView } from "../src/lib/map-config";

const name = `osmls_first_${Date.now()}`;
const base = new URL(process.env.DATABASE_URL!);
const urlOf = (database: string) => Object.assign(new URL(base), { pathname: `/${database}` }).toString();
const admin = new Client({ connectionString: urlOf("postgres") });
const SECRET = "a-secret-of-this-tests-own-0123456789abcdef";

const run = async (script: string, args: string[] = [], env: Record<string, string> = {}) =>
  promisify(execFile)("pnpm", ["exec", "tsx", script, ...args], { env: { ...process.env, DATABASE_URL: urlOf(name), BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: "https://mls.example.org", SMTP_URL: "smtp://localhost:1", MAIL_FROM: "x@example.org", ...env } })
    .then(({ stdout, stderr }) => ({ code: 0, said: stdout + stderr }), (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, said: e.stdout + e.stderr }));
const PAT = ["--first", "Pat", "--last", "Lee", "--email", "Pat@Example.org"];
const create = (args = PAT, env = {}) => run("scripts/create-administrator.ts", args, env);
async function rows(query: string) {
  const c = new Client({ connectionString: urlOf(name) });
  await c.connect();
  try {
    return (await c.query(query)).rows;
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  await admin.connect();
  await admin.query(`create database ${name}`);
  expect((await run("scripts/migrate.ts")).said).toContain("Migrations applied.");
}, 60_000);
afterAll(async () => {
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.end();
  await pool.end();
});

describe("a new installation", () => {
  it("starts with nobody in it and nothing invented", async () => {
    for (const table of ["Member", "Office", "Property", "Media", "user", "OsmlsListingDraft"]) expect([table, await rows(`select count(*)::int as n from "${table}"`)]).toEqual([table, [{ n: 0 }]]);
  });

  it("makes no administrator while its settings are not its own, or the command is incomplete", async () => {
    const refused = async (said: RegExp, args?: string[], env?: Record<string, string>) => {
      const result = await create(args, env);
      expect(result.code).toBe(1);
      expect(result.said).toMatch(/No administrator was made/);
      expect(result.said).toMatch(said);
    };
    await refused(/is the sample published with OSMLS/, PAT, { BETTER_AUTH_SECRET: "dev-only-secret-change-me-before-any-real-use" });
    await refused(/BETTER_AUTH_SECRET is not set/, PAT, { BETTER_AUTH_SECRET: "" });
    await refused(/BETTER_AUTH_URL is not set/, PAT, { BETTER_AUTH_URL: "mls.example.org" });
    await refused(/A first name is required[\s\S]*Usage:/, ["--last", "Lee", "--email", "pat@example.org"]);
    await refused(/Enter one email address/, ["--first", "Pat", "--last", "Lee", "--email", "pat"]);
    await refused(/Usage:/, [...PAT, "--password", "hunter2"]);
    expect(await rows(`select count(*)::int as n from "Member"`)).toEqual([{ n: 0 }]);
    expect(await rows(`select count(*)::int as n from "user"`)).toEqual([{ n: 0 }]);
  }, 60_000);

  it("makes one administrator, however many times and however close together it is asked", async () => {
    const people = ["one", "two", "three"].map((who) => ["--first", who, "--last", "Lee", "--email", `${who}@example.org`]);
    const results = await Promise.all(people.map((p) => create(p)));
    expect(results.map((r) => r.code).sort()).toEqual([0, 1, 1]);
    for (const r of results.filter((x) => x.code === 1)) expect(r.said).toMatch(/already has members/);
    const made = await rows(`select "MemberEmail", "OsmlsRole", "MemberStatus", "OfficeKey", "OsmlsCapabilities" from "Member"`);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ OsmlsRole: "staff", MemberStatus: "Active", OfficeKey: null, OsmlsCapabilities: ["members", "offices", "settings", "compliance", "data", "imports", "staff"] });
    expect(await rows(`select count(*)::int as n from "user"`)).toEqual([{ n: 1 }]);
    expect(await rows(`select "ChangeType", "ChangedByMemberKey" = "ResourceRecordKey" as self from "HistoryTransactional"`)).toEqual([{ ChangeType: "First Administrator", self: true }]);

    // The link is given, though email is set, and it is the only way in: nothing has a password yet.
    const said = results.find((r) => r.code === 0)!.said;
    const link = /https:\/\/mls\.example\.org\/set-password\/([\w-]{43})/.exec(said)!;
    expect(said).toMatch(/works once, for 24 hours/);
    expect(await rows(`select count(*)::int as n from "account"`)).toEqual([{ n: 0 }]);
    // What is stored would not let its reader in.
    expect(JSON.stringify(await rows(`select * from "verification"`))).not.toContain(link[1]);
  }, 60_000);

  it("gives no second way to be an administrator, whatever has become of the first", async () => {
    for (const state of [`"MemberStatus" = 'Inactive'`, `"OsmlsCapabilities" = '{}'`, `"OsmlsRole" = 'staff'`]) {
      await rows(`update "Member" set ${state}`);
      expect((await create()).said).toMatch(/already has members/);
    }
    expect(await rows(`select count(*)::int as n from "Member"`)).toEqual([{ n: 1 }]);
  }, 60_000);

  it("lets its operator restore that administrator, and no one else, from the command", async () => {
    const restore = (args: string[], env = {}) => run("scripts/restore-administrator.ts", args, env);
    const [{ MemberEmail: email }] = await rows(`update "Member" set "MemberStatus" = 'Active', "OsmlsCapabilities" = '{staff}' returning "MemberEmail"`);
    expect((await restore(["--email", email], { BETTER_AUTH_URL: "" })).said).toMatch(/Nothing was changed[\s\S]*BETTER_AUTH_URL is not set/);
    const asked = await restore([]);
    expect(asked.code).toBe(1);
    expect(asked.said).toMatch(/Nothing was changed[\s\S]*--email/);
    expect(asked.said).toContain(email);
    const done = await restore(["--email", email]);
    expect(done.code).toBe(0);
    expect(done.said).toMatch(/https:\/\/mls\.example\.org\/set-password\/[\w-]{43}/);
    expect(await rows(`select count(*)::int as n from "verification"`)).toEqual([{ n: 1 }]);
  }, 60_000);

  it("is never given demonstration data, though it has no office yet", async () => {
    expect((await run("scripts/seed.ts")).said).toContain("seed skipped");
    expect(await rows(`select count(*)::int as n from "Office"`)).toEqual([{ n: 0 }]);
  }, 60_000);
});

describe("starting the application", () => {
  const PUBLISHED = "dev-only-secret-change-me-before-any-real-use";
  const start = (env: Record<string, string>) => run("scripts/check-start.ts", [], env);

  it("is refused to somebody's own installation with a published secret or none, every time", async () => {
    for (const secret of [PUBLISHED, ` ${PUBLISHED} `, "", "   "]) {
      const result = await start({ BETTER_AUTH_SECRET: secret });
      expect([secret, result.code]).toEqual([secret, 1]);
      expect(result.said).toMatch(/OSMLS did not start/);
      expect(result.said).not.toContain(PUBLISHED);
    }
  }, 60_000);

  it("is not allowed one by who its members are", async () => {
    // The test database holds the demonstration's people. Nothing says that it is the demonstration.
    expect((await start({ BETTER_AUTH_SECRET: PUBLISHED, DATABASE_URL: process.env.DATABASE_URL! })).code).toBe(1);
    const [kept] = await rows(`select "MemberKey", "MemberEmail" from "Member"`);
    await rows(`update "Member" set "MemberEmail" = 'alex.rivera@osmls.example'`);
    try {
      expect((await start({ BETTER_AUTH_SECRET: PUBLISHED })).code).toBe(1);
    } finally {
      await rows(`update "Member" set "MemberEmail" = '${kept.MemberEmail}'`);
    }
  }, 60_000);

  it("goes ahead with a secret of its own, warning if it is short, and needs no database to say so", async () => {
    expect(await start({})).toMatchObject({ code: 0 });
    expect((await start({})).said).not.toMatch(/Warning/);
    const short = await start({ BETTER_AUTH_SECRET: "short-but-its-own" });
    expect(short.code).toBe(0);
    expect(short.said).toMatch(/Warning: BETTER_AUTH_SECRET is shorter/);
    expect((await start({ DATABASE_URL: "postgres://nobody:x@localhost:1/none" })).code).toBe(0);
  }, 60_000);

  it("goes ahead with the published one only where it is said to be a demonstration", async () => {
    expect((await start({ BETTER_AUTH_SECRET: PUBLISHED, OSMLS_DEMONSTRATION: "yes" })).code).toBe(0);
    for (const unsure of ["", "no", "true", "1", "YES please"]) expect([unsure, (await start({ BETTER_AUTH_SECRET: PUBLISHED, OSMLS_DEMONSTRATION: unsure })).code]).toEqual([unsure, 1]);
    // It is said in one place, and not where an installation of somebody's own is set up.
    expect(readFileSync("docker-compose.demo.yml", "utf8")).toMatch(/OSMLS_DEMONSTRATION: "yes"/);
    for (const file of ["docker-compose.yml", "installation.env.example", ".env.example", "Dockerfile"]) expect([file, readFileSync(file, "utf8").includes("OSMLS_DEMONSTRATION")]).toEqual([file, false]);
  }, 60_000);

  it("does not make the first administrator with the published one, demonstration or not", async () => {
    const result = await create(PAT, { BETTER_AUTH_SECRET: PUBLISHED, OSMLS_DEMONSTRATION: "yes" });
    expect(result.said).toMatch(/No administrator was made[\s\S]*sample published/);
  }, 60_000);

  it("is what `pnpm start` asks first", async () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
    expect(scripts.start).toMatch(/check-start\.ts && next start$/);
  });
});

describe("telling a demonstration from somebody's own", () => {
  it("knows invented people when it says so on the page, which decides nothing else", async () => {
    expect(await hasInventedPeople()).toBe(true);
    expect(isDeclaredDemonstration({})).toBe(false);
  });
  it("accepts settings of its own", () => {
    expect(settingsToFix({ BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: "https://mls.example.org" })).toEqual([]);
    expect(settingsToFix({ BETTER_AUTH_SECRET: "short", BETTER_AUTH_URL: "http://localhost:3000" })).toEqual(["BETTER_AUTH_SECRET is shorter than 32 characters."]);
  });
  it("opens maps where the operator says, and not at a place that is none", () => {
    expect(mapView("36.17, -115.14, 10")).toEqual({ latitude: 36.17, longitude: -115.14, zoom: 10 });
    for (const bad of [undefined, "", "36.17,-115.14", "a,b,c", "95,0,3", "0,200,3", "0,0,40", "1,,3"]) expect(mapView(bad)).toBeNull();
  });
});
