/*
 * Prepares an installation of invented data for the load player (bench/load.ts), and writes down who and
 * what the player will use: the members at work, the listings each may change, listings to open, towns and
 * words to search by, and keys for feed readers, which it makes.
 *
 *   pnpm load:population --out data/load/population.json
 *
 *   --out FILE         where to write it (default data/load/population.json; data/ is not committed)
 *   --subscribers N    how many subscribers the installation stands for (default: its agents who can sign in)
 *
 * It reads the database DATABASE_URL names, and adds to it feed readers named "Load player reader N",
 * whose keys last a week. It refuses an installation with any member whose address does not end in
 * ".example": the player signs in as members and changes the prices of their listings, so it is only ever
 * for invented data. The file holds the readers' keys, so it is not for committing. It does not hold the
 * members' password, which the player is given when it runs.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { db, pool } from "../src/db";
import { member } from "../src/db/schema";
import { can } from "../src/lib/access";
import { createDataConsumer } from "../src/lib/data-exchange";
import { busyHour } from "./load-plan";

export type Population = {
  madeAt: string;
  subscribers: number;
  listings: number;
  /** Addresses of the members at work. Those who can save have listings of their own for sale. */
  atWork: string[];
  savers: { email: string; listings: string[] }[];
  /** Keys of listings to open: for sale, and sold. */
  forSale: string[];
  sold: string[];
  towns: { city: string; zip: string; latitude: number | null; longitude: number | null }[];
  words: string[];
  prices: { low: number; high: number };
  /** Feed readers' keys, and the number of the last change each has already read. */
  readers: string[];
  lastChange: number;
};

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback;
};
const out = path.resolve(option("out", "data/load/population.json"));
const rows = async <T>(query: ReturnType<typeof sql>) => (await db.execute(query)).rows as T[];

const members = await db.select().from(member);
const real = members.find((m) => !m.MemberEmail.toLowerCase().endsWith(".example"));
if (real) throw new Error("This installation has a member whose address does not end in .example. The load player is only for invented data.");

const agents = members.filter((m) => m.OsmlsRole === "agent" && m.MemberStatus === "Active" && m.OsmlsUserId);
const subscribers = Number(option("subscribers", String(agents.length)));
const hour = busyHour(subscribers);
const staff = members.find((m) => can(m, "data"));
if (!staff) throw new Error("No MLS staff member here may manage data consumers, so no feed reader can be made.");

// The members at work, in an order that is the same each time and follows nothing about them.
const own = new Map((await rows<{ agent: string; listings: string[] }>(sql`
  select "ListAgentKey" as agent, (array_agg("ListingKey"::text order by md5("ListingKey"::text)))[1:10] as listings
  from "Property" where "StandardStatus" = 'Active' group by 1`)).map((r) => [r.agent, r.listings]));
const shuffled = (await rows<{ key: string }>(sql`select "MemberKey" as key from "Member" order by md5("MemberKey"::text)`)).map((r) => r.key);
const byKey = new Map(agents.map((a) => [a.MemberKey, a]));
const atWork = shuffled.flatMap((key) => byKey.get(key) ?? []).slice(0, hour.atWork);
const savers = atWork.filter((a) => own.has(a.MemberKey)).slice(0, 200).map((a) => ({ email: a.MemberEmail, listings: own.get(a.MemberKey)! }));
if (savers.length === 0) throw new Error("None of the members at work has a listing of their own for sale, so nothing could be saved.");

const keys = async (statuses: ReturnType<typeof sql>, limit: number) =>
  (await rows<{ key: string }>(sql`select "ListingKey"::text as key from "Property" where "StandardStatus" in (${statuses}) order by md5("ListingKey"::text) limit ${limit}`)).map((r) => r.key);
const forSale = await keys(sql`'Active', 'Coming Soon'`, 3000);
const sold = await keys(sql`'Closed'`, 1000);
const towns = await rows<Population["towns"][number]>(sql`
  select "City" as city, "PostalCode" as zip, avg("Latitude")::float8 as latitude, avg("Longitude")::float8 as longitude
  from "Property" where "StandardStatus" in ('Active', 'Coming Soon') and "City" is not null and "PostalCode" is not null
  group by 1, 2 order by count(*) desc, 1 limit 200`);
const words = (await rows<{ word: string }>(sql`
  select split_part("StreetName", ' ', 1) as word from "Property" where "StandardStatus" in ('Active', 'Coming Soon')
  group by 1 having length(split_part("StreetName", ' ', 1)) >= 3 order by count(*) desc, 1 limit 40`)).map((r) => r.word);
const [prices] = await rows<Population["prices"]>(sql`
  select coalesce(percentile_disc(0.2) within group (order by "ListPrice"), 0)::float8 as low, coalesce(percentile_disc(0.8) within group (order by "ListPrice"), 0)::float8 as high
  from "Property" where "StandardStatus" in ('Active', 'Coming Soon')`);
const [{ listings, last }] = await rows<{ listings: number; last: number }>(sql`
  select (select count(*)::int from "Property") as listings, (select coalesce(max("EntityEventSequence"), 0)::float8 from "OsmlsEntityEvent") as last`);

const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
const readers: string[] = [];
for (let i = 1; i <= hour.readers; i++) readers.push((await createDataConsumer(staff, { name: `Load player reader ${i} (${stamp})`, feed: "full", expiresInDays: 7 })).token);

const population: Population = { madeAt: new Date().toISOString(), subscribers, listings, atWork: atWork.map((a) => a.MemberEmail), savers, forSale, sold, towns, words, prices, readers, lastChange: last };
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(population, null, 1));
console.log(`${out}: ${subscribers} subscribers, ${listings} listings; ${population.atWork.length} members at work, ${savers.length} of them with listings to change; ${forSale.length} listings for sale and ${sold.length} sold to open; ${towns.length} towns; ${readers.length} feed readers made.`);
await pool.end();
