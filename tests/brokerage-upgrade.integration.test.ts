/*
 * Upgrading an installation to brokerages as records. A scratch database is
 * brought to the state before migration 0025, given offices grouped as an
 * installation would have them, agents and listings, and then upgraded with
 * the real migration file. Nobody's access may change with the upgrade.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const NAME = "osmls_brokerage_upgrade_test";
const UPGRADE = "0025_brokerages.sql";
const NOT_NAMED = "00000000-0000-0000-0000-000000000000";
const url = (database: string) => {
  const u = new URL(process.env.DATABASE_URL!);
  u.pathname = `/${database}`;
  return u.toString();
};
let admin: Client;
let scratch: Client;

const apply = async (file: string) => {
  for (const statement of readFileSync(join("drizzle", file), "utf8").split("--> statement-breakpoint")) await scratch.query(statement);
};
const addOffice = async (id: string, name: string, main: string | null = null) =>
  (await scratch.query(`insert into "Office" ("OfficeMlsId", "OfficeName", "MainOfficeKey") values ($1, $2, $3) returning "OfficeKey"`, [id, name, main])).rows[0].OfficeKey as string;
const addAgent = async (id: string, office: string) => {
  await scratch.query(`insert into "user" ("id", "name", "email") values ($1, $1, $1 || '@osmls.example')`, [id]);
  return (
    await scratch.query(
      `insert into "Member" ("MemberMlsId", "MemberFirstName", "MemberLastName", "MemberFullName", "MemberEmail", "OfficeKey", "OsmlsRole", "OsmlsUserId")
       values ($1, $1, $1, $1, $1 || '@osmls.example', $2, 'agent', $1) returning "MemberKey"`,
      [id, office],
    )
  ).rows[0].MemberKey as string;
};
const addListing = async (number: string, agent: string, office: string, heldBy?: string) =>
  (
    await scratch.query(
      `insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate", "StreetNumber", "StreetName", "City",
         "StateOrProvince", "PostalCode", "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger", "ListAgentKey", "ListOfficeKey"${heldBy ? `, "OsmlsBrokerageKey"` : ""})
       values ('Active', 'Residential', 500000, 500000, '2026-01-05', $1, 'Upgrade Rd', 'Upgradeville', 'WA', '96571', $1 || ' Upgrade Rd', 3, 2, $2, $3${heldBy ? ", $4" : ""})
       returning "ListingKey"`,
      heldBy ? [number, agent, office, heldBy] : [number, agent, office],
    )
  ).rows[0].ListingKey as string;
const brokerageOfListing = async (key: string) => (await scratch.query(`select "OsmlsBrokerageKey" as k from "Property" where "ListingKey" = $1`, [key])).rows[0].k as string;
const officeRow = async (key: string) =>
  (await scratch.query(`select o."OsmlsBrokerageKey" as k, b."BrokerageName" as name from "Office" o join "OsmlsBrokerage" b on b."BrokerageKey" = o."OsmlsBrokerageKey" where o."OfficeKey" = $1`, [key]))
    .rows[0] as { k: string; name: string };

let main: string, branch: string, alone: string, empty: string;
let atMain: string, atBranch: string, atAlone: string;

beforeAll(async () => {
  admin = new Client({ connectionString: url("postgres") });
  await admin.connect();
  await admin.query(`drop database if exists ${NAME} with (force)`);
  await admin.query(`create database ${NAME}`);
  scratch = new Client({ connectionString: url(NAME) });
  await scratch.connect();
  for (const file of readdirSync("drizzle").filter((f) => f.endsWith(".sql") && f < UPGRADE).sort()) await apply(file);
  // As an installation would stand: a firm with a branch, a firm of one office, and an office with nobody in it.
  main = await addOffice("M1", "Harbor Main");
  branch = await addOffice("B1", "Harbor Branch", main);
  alone = await addOffice("A1", "Solo Realty");
  empty = await addOffice("E1", "Empty Office");
  atMain = await addListing("1", await addAgent("AG-M", main), main);
  atBranch = await addListing("2", await addAgent("AG-B", branch), branch);
  atAlone = await addListing("3", await addAgent("AG-A", alone), alone);
  await apply(UPGRADE);
});
afterAll(async () => {
  await scratch.end();
  await admin.query(`drop database if exists ${NAME} with (force)`);
  await admin.end();
});

describe("upgrading to brokerages as records", () => {
  it("makes one brokerage of each main office with its branches, and of each office standing alone, named for it", async () => {
    const brokerages = (await scratch.query(`select "BrokerageName" as name from "OsmlsBrokerage" order by 1`)).rows.map((r) => r.name);
    expect(brokerages).toEqual(["Empty Office", "Harbor Main", "Solo Realty"]);
    expect(await officeRow(main)).toEqual({ k: main, name: "Harbor Main" });
    // The branch belongs to its main office's brokerage, not one of its own.
    expect(await officeRow(branch)).toEqual({ k: main, name: "Harbor Main" });
    expect((await officeRow(alone)).name).toBe("Solo Realty");
    expect((await officeRow(empty)).name).toBe("Empty Office");
  });

  it("has each listing held by the brokerage its office belonged to, so that nobody's access changes", async () => {
    expect(await brokerageOfListing(atMain)).toBe((await officeRow(main)).k);
    expect(await brokerageOfListing(atBranch)).toBe((await officeRow(main)).k);
    expect(await brokerageOfListing(atAlone)).toBe((await officeRow(alone)).k);
    // Every listing's agent is in an office of the brokerage that holds it, as before.
    const { rows } = await scratch.query(
      `select count(*)::int as n from "Property" p join "Member" m on m."MemberKey" = p."ListAgentKey" join "Office" o on o."OfficeKey" = m."OfficeKey" where o."OsmlsBrokerageKey" <> p."OsmlsBrokerageKey"`,
    );
    expect(rows[0].n).toBe(0);
    expect((await scratch.query(`select count(*)::int as n from "Property" where "OsmlsBrokerageKey" = $1`, [NOT_NAMED])).rows[0].n).toBe(0);
  });

  it("afterwards gives an office or a listing entered without naming a brokerage the right one, and keeps one that was named", async () => {
    const newBranch = await addOffice("B2", "Harbor East", main);
    expect(await officeRow(newBranch)).toEqual({ k: main, name: "Harbor Main" });
    const newFirm = await addOffice("N1", "New Firm");
    const firm = await officeRow(newFirm);
    expect(firm.name).toBe("New Firm");
    expect([main, alone, empty]).not.toContain(firm.k);
    const agent = await addAgent("AG-N", newFirm);
    expect(await brokerageOfListing(await addListing("4", agent, newFirm))).toBe(firm.k);
    // A listing serviced from one office and held by another brokerage, said outright, is stored as said.
    expect(await brokerageOfListing(await addListing("5", agent, newFirm, main))).toBe(main);
    // No brokerage that does not exist can be named, and the stand-in for "not named" is never stored.
    await expect(addListing("6", agent, newFirm, "11111111-1111-4111-8111-111111111111")).rejects.toThrow(/foreign key/);
  });
});

describe("upgrading to positions and brokerage staff", () => {
  it("appoints nobody, changes nobody's kind, and then allows brokerage staff and one responsible broker at a time", async () => {
    const before = (await scratch.query(`select "MemberKey", "OsmlsRole", "OfficeKey", "MemberStatus" from "Member" order by "MemberKey"`)).rows;
    await apply("0026_positions_and_brokerage_staff.sql");
    expect((await scratch.query(`select "MemberKey", "OsmlsRole", "OfficeKey", "MemberStatus" from "Member" order by "MemberKey"`)).rows).toEqual(before);
    // OSMLS does not guess who a responsible broker is: there is none until staff say.
    expect((await scratch.query(`select count(*)::int as n from "OsmlsPosition"`)).rows[0].n).toBe(0);

    await scratch.query(`update "Member" set "OsmlsRole" = 'brokerage' where "MemberMlsId" = 'AG-A'`);
    await expect(scratch.query(`update "Member" set "OsmlsRole" = 'owner' where "MemberMlsId" = 'AG-A'`)).rejects.toThrow(/Member_OsmlsRole_valid/);
    const who = async (id: string) => (await scratch.query(`select "MemberKey" as k from "Member" where "MemberMlsId" = $1`, [id])).rows[0].k as string;
    const give = (id: string, office: string | null) =>
      who(id).then((k) => scratch.query(`insert into "OsmlsPosition" ("MemberKey", "Position", "BrokerageKey", "OfficeKey") values ($1, 'Responsible Broker', $2, $3)`, [k, main, office]));
    await give("AG-M", null);
    await give("AG-B", branch);
    // The database itself holds to one at a time, for the whole brokerage and for each office.
    await expect(give("AG-B", null)).rejects.toThrow(/unique/);
    await expect(give("AG-M", branch)).rejects.toThrow(/unique/);
    await expect(scratch.query(`insert into "OsmlsPosition" ("MemberKey", "Position", "BrokerageKey") values ($1, 'Owner', $2)`, [await who("AG-M"), main])).rejects.toThrow(/check constraint/);
  });
});
