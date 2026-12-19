/*
 * Loads the optional Las Vegas demo: one brokerage, one agent, one MLS staff
 * account, and fictional listings with photos, for trying OSMLS on listings
 * that look like real ones. The Washington demo (scripts/seed.ts) stays the default.
 *
 * The homes are few and each is there for a reason: ten for sale across two
 * cities and a wide range of prices and sizes, so an active search has
 * something to narrow, and three recent sales near the first of them and like
 * it, so "Find comparables" has something to find.
 *
 * This never writes to the database in DATABASE_URL. It works in a database of
 * its own on the same server, always named osmls_lasvegas, which it creates and
 * migrates if need be, and it keeps that database's photos in their own folder.
 * A home that is already there, whole, is left alone, with its keys; a home that
 * is not there is added. A home that is there in part, as after an interrupted
 * run, is reported and nothing is added: run again with --reset, which deletes
 * that database and its photos and starts over.
 *
 * Everything here is invented: the people, the brokerage, the communities of
 * Emberline Ridge (Las Vegas) and Halden Mesa (Henderson) and their addresses.
 * The demo pins are illustrative. No building was visible at any marked
 * location in the September 2025 imagery reviewed; see the README beside the
 * photos, and check current imagery before adding a pin or showing these on a
 * public map.
 */
import { execFileSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";
import type { ListingInput } from "../src/lib/listing-input";

/*
 * The homes. Each has a folder of photos beside this script, named by its
 * parcel number; they are added in the order given, so the first is the cover.
 * `then` is what happened to the listing after it was entered, each change so
 * many days ago.
 */
type Fields = Omit<ListingInput, "ListingContractDate">;
type Home = { enteredDaysAgo: number; photos: string[]; fields: Fields; then?: { daysAgo: number; set: Partial<ListingInput> }[] };
const photosDir = path.join(import.meta.dirname, "las-vegas-demo", "photos");
const demo = (community: string) => `Demo listing: a fictional property in the fictional community of ${community}. The map location is illustrative. `;

const home = (
  number: number,
  set: Partial<Fields> & Pick<Fields, "StreetNumber" | "StreetName" | "ListPrice" | "Latitude" | "Longitude">,
  remarks: string,
  community = "Emberline Ridge",
): Fields => ({
  StandardStatus: "Active",
  PropertyType: "Residential",
  UnitNumber: null,
  City: "Las Vegas",
  CountyOrParish: "Clark County",
  // Not in the form of a real Clark County parcel number.
  ParcelNumber: `DEMO-LV-${String(number).padStart(4, "0")}`,
  // The approximate ZIP code area each pin falls in (2020 Census ZIP Code Tabulation Areas): 89156 here, 89044 for
  // Halden Mesa. That places a home on the map; it does not make an invented address one the post office knows.
  PostalCode: "89156",
  StateOrProvince: "NV",
  BedroomsTotal: 4,
  BathroomsTotalInteger: 4,
  LivingArea: null,
  LotSizeAcres: null,
  YearBuilt: null,
  PublicRemarks: demo(community) + remarks,
  ShowingInstructions: "Synthetic demo instructions. Call the listing agent to arrange a time.",
  ShowingRequirements: ["Appointment Only", "Call Listing Agent"],
  ShowingContactName: "Listing agent",
  ShowingContactPhone: "555-0199",
  ShowingContactType: ["Agent"],
  LockBoxType: [],
  LockBoxLocation: null,
  ClosePrice: null,
  CloseDate: null,
  ...set,
});
const pending = (daysAgo: number) => ({ daysAgo, set: { StandardStatus: "Pending" as const } });
// The sale date is filled in from daysAgo when the change is applied.
const closed = (daysAgo: number, price: number) => ({ daysAgo, set: { StandardStatus: "Closed" as const, OsmlsBuyerRepresentation: "No agent" as const, ClosePrice: price } });

const homes: Home[] = [
  // For sale. The first is also the subject of the comparables below.
  {
    enteredDaysAgo: 9,
    photos: ["1-exterior.jpg", "2-great-room.jpg", "3-terrace.jpg"],
    fields: home(
      1,
      { StreetNumber: "18", StreetName: "Emberline Ridge Ct", ListPrice: 4_850_000, Latitude: 36.18, Longitude: -115.0072, BedroomsTotal: 5, BathroomsTotalInteger: 6, LivingArea: 7200, LotSizeAcres: 1.12, YearBuilt: 2024 },
      "Hillside contemporary above the Las Vegas Valley, with walls of glass facing the city lights, a great room that opens to the terrace, an infinity-edge pool, and a lower-level guest suite.",
    ),
  },
  {
    enteredDaysAgo: 23,
    photos: ["1-exterior.jpg", "2-living-room.jpg", "3-kitchen.jpg"],
    fields: home(
      5,
      { StreetNumber: "7", StreetName: "Cinder Vista Ln", ListPrice: 2_495_000, Latitude: 36.1783, Longitude: -115.0055, BedroomsTotal: 4, BathroomsTotalInteger: 4, LivingArea: 3900, LotSizeAcres: 0.34, YearBuilt: 2022 },
      "Two-storey modern in white stucco and cedar, with an upper balcony toward the valley, an open living level, and a glass-doored two-car garage.",
    ),
    then: [{ daysAgo: 6, set: { ListPrice: 2_450_000 } }],
  },
  {
    enteredDaysAgo: 4,
    photos: ["1-exterior.jpg", "2-living-room.jpg", "3-primary-bedroom.jpg"],
    fields: home(
      6,
      { StreetNumber: "31", StreetName: "Cinder Vista Ln", ListPrice: 1_375_000, Latitude: 36.1795, Longitude: -115.004, BedroomsTotal: 3, BathroomsTotalInteger: 3, LivingArea: 2650, LotSizeAcres: 0.21, YearBuilt: 2021 },
      "Single-storey modern in charcoal stucco and block, with a deep entry overhang, a bright open plan, and a low-water desert garden.",
    ),
  },
  // More for sale, so a search has a range of prices and sizes to work through, in two cities.
  {
    enteredDaysAgo: 2,
    photos: ["1-exterior.jpg", "2-living-room.jpg", "3-kitchen.jpg"],
    fields: home(
      7,
      { StreetNumber: "54", StreetName: "Cinder Vista Ln", ListPrice: 899_000, Latitude: 36.1772, Longitude: -115.0072, BedroomsTotal: 3, BathroomsTotalInteger: 2, LivingArea: 1950, LotSizeAcres: 0.17, YearBuilt: 2019 },
      "Single-storey ranch with a covered front porch, an updated kitchen, a brick fireplace in the living room, and a two-car garage.",
    ),
  },
  {
    enteredDaysAgo: 16,
    photos: ["1-exterior.jpg", "2-great-room.jpg", "3-courtyard.jpg"],
    fields: home(
      8,
      { StreetNumber: "3", StreetName: "Ashfall Terrace", ListPrice: 1_895_000, Latitude: 36.1805, Longitude: -115.0105, BedroomsTotal: 4, BathroomsTotalInteger: 4, LivingArea: 3300, LotSizeAcres: 0.29, YearBuilt: 2020 },
      "Spanish-modern courtyard home in white stucco and clay tile, with steel-framed doors opening the great room to a private courtyard and plunge pool.",
    ),
  },
  {
    enteredDaysAgo: 31,
    photos: ["1-exterior.jpg", "2-great-room.jpg", "3-primary-suite.jpg"],
    fields: home(
      9,
      { StreetNumber: "27", StreetName: "Ashfall Terrace", ListPrice: 3_495_000, Latitude: 36.183, Longitude: -115.007, BedroomsTotal: 5, BathroomsTotalInteger: 5, LivingArea: 5200, LotSizeAcres: 0.52, YearBuilt: 2023 },
      "Two-storey contemporary with a cantilevered upper floor, a tile-clad fireplace wall, a floating stair, and an upper primary suite looking over the valley.",
    ),
    then: [{ daysAgo: 10, set: { ListPrice: 3_350_000 } }],
  },
  {
    enteredDaysAgo: 12,
    photos: ["1-exterior.jpg", "2-living-room.jpg", "3-pool-terrace.jpg"],
    fields: home(
      10,
      { StreetNumber: "1", StreetName: "Emberline Summit Dr", ListPrice: 7_900_000, Latitude: 36.1828, Longitude: -115.0035, BedroomsTotal: 6, BathroomsTotalInteger: 8, LivingArea: 10400, LotSizeAcres: 2.3, YearBuilt: 2025 },
      "Hilltop estate in bronze, glass and travertine, with a sunken living room open to the terrace, an infinity-edge pool above the city lights, and a glass-walled car gallery.",
    ),
  },
  {
    enteredDaysAgo: 5,
    photos: ["1-exterior.jpg", "2-living-room.jpg", "3-backyard.jpg"],
    fields: home(
      11,
      { StreetNumber: "14", StreetName: "Halden Mesa Way", City: "Henderson", PostalCode: "89044", ListPrice: 1_150_000, Latitude: 35.974, Longitude: -115.032, BedroomsTotal: 3, BathroomsTotalInteger: 3, LivingArea: 2400, LotSizeAcres: 0.2, YearBuilt: 2022 },
      "Single-storey modern farmhouse with a vaulted living room open to the kitchen, a covered patio, and a pool in a walled backyard.",
      "Halden Mesa",
    ),
  },
  {
    enteredDaysAgo: 38,
    photos: ["1-exterior.jpg", "2-great-room.jpg", "3-kitchen.jpg"],
    fields: home(
      12,
      { StreetNumber: "40", StreetName: "Halden Mesa Way", City: "Henderson", PostalCode: "89044", ListPrice: 2_875_000, Latitude: 35.9748, Longitude: -115.0305, BedroomsTotal: 4, BathroomsTotalInteger: 5, LivingArea: 4600, LotSizeAcres: 0.44, YearBuilt: 2018 },
      "Tuscan-inspired two-storey around a paver motor court and fountain, with a coffered great room, arched doors to a loggia, and a stone-hooded kitchen.",
      "Halden Mesa",
    ),
  },
  {
    enteredDaysAgo: 20,
    photos: ["1-exterior.jpg", "2-great-room.jpg", "3-terrace.jpg"],
    fields: home(
      13,
      { StreetNumber: "8", StreetName: "Halden Crest Ct", City: "Henderson", PostalCode: "89044", ListPrice: 6_250_000, Latitude: 35.9732, Longitude: -115.0335, BedroomsTotal: 5, BathroomsTotalInteger: 7, LivingArea: 8900, LotSizeAcres: 1.7, YearBuilt: 2024 },
      "Organic-modern estate of curving sandstone and plaster under a copper-edged roof, with a great room around a circular fireplace and a pool set among natural boulders.",
      "Halden Mesa",
    ),
  },
  // Sold in the last six months, within a mile of 18 Emberline Ridge Ct and like it in size and bedrooms.
  {
    enteredDaysAgo: 150,
    photos: ["1-exterior.jpg", "2-great-room.jpg", "3-pool-court.jpg"],
    fields: home(
      2,
      { StreetNumber: "42", StreetName: "Emberline Ridge Ct", ListPrice: 4_650_000, Latitude: 36.1812, Longitude: -115.0058, BedroomsTotal: 5, BathroomsTotalInteger: 6, LivingArea: 6900, LotSizeAcres: 0.98, YearBuilt: 2023 },
      "Desert modern in rammed earth and weathered steel, with a gravel motor court, a great room under deep overhangs, and a pool court facing the valley.",
    ),
    then: [pending(129), closed(84, 4_550_000)],
  },
  {
    enteredDaysAgo: 110,
    photos: ["1-exterior.jpg", "2-great-room.jpg", "3-courtyard.jpg"],
    fields: home(
      3,
      { StreetNumber: "9", StreetName: "Emberline Ridge Ct", ListPrice: 4_200_000, Latitude: 36.1789, Longitude: -115.0085, BedroomsTotal: 4, BathroomsTotalInteger: 5, LivingArea: 6100, LotSizeAcres: 0.87, YearBuilt: 2022 },
      "Single-storey desert contemporary in stucco and ledgestone, with a pivot-door entry courtyard and fountain, a great room, and a side-entry garage.",
    ),
    then: [pending(98), closed(56, 4_200_000)],
  },
  {
    enteredDaysAgo: 170,
    photos: ["1-exterior.jpg", "2-great-room.jpg", "3-terrace.jpg"],
    fields: home(
      4,
      { StreetNumber: "60", StreetName: "Emberline Ridge Ct", ListPrice: 5_750_000, Latitude: 36.1818, Longitude: -115.009, BedroomsTotal: 6, BathroomsTotalInteger: 7, LivingArea: 8300, LotSizeAcres: 1.46, YearBuilt: 2024 },
      "Three pavilions in white plaster and basalt stepping across the slope, joined by a glass bridge, with a reflecting pool at the entry stair and a wide auto court.",
    ),
    then: [{ daysAgo: 121, set: { ListPrice: 5_500_000 } }, pending(88), closed(41, 5_350_000)],
  },
];

// Everything the demo is built from is read before anything is created or, with
// --reset, deleted: a missing password or photo stops the run with nothing changed.
const password = process.env.DEMO_PASSWORD;
if (!password) throw new Error("DEMO_PASSWORD is not set. Copy .env.example to .env.");
const sources = new Map<string, Buffer[]>();
for (const h of homes) {
  const parcel = h.fields.ParcelNumber ?? "";
  sources.set(parcel, await Promise.all(h.photos.map((file) => readFile(path.join(photosDir, parcel, file)))));
}

const base = process.env.DATABASE_URL;
if (!base) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");
// The demo's database is on the same server under a fixed name, so it is the
// configured database only if that one has this name, which is refused.
const name = "osmls_lasvegas";
const mediaFolder = "./data/las-vegas-media";
const target = new URL(base);
if (decodeURIComponent(target.pathname.slice(1)) === name)
  throw new Error(`DATABASE_URL already names ${name}. Point it at the default database; this script makes ${name} beside it.`);
target.pathname = `/${name}`;
const reset = process.argv.includes("--reset");

const adminUrl = new URL(target);
adminUrl.pathname = "/postgres";
const admin = new Client({ connectionString: adminUrl.toString() });
await admin.connect();
if (reset) {
  await admin.query(`drop database if exists ${name} with (force)`);
  await rm(mediaFolder, { recursive: true, force: true });
}
const exists = (await admin.query("select 1 from pg_database where datname = $1", [name])).rowCount;
if (!exists) await admin.query(`create database ${name}`);
await admin.end();

// Everything from here on, including the modules imported below, works in the demo database.
process.env.DATABASE_URL = target.toString();
process.env.MEDIA_DIR = mediaFolder;
execFileSync("pnpm", ["exec", "tsx", "scripts/migrate.ts"], { env: process.env, stdio: "inherit" });

const { and, asc, eq } = await import("drizzle-orm");
const { db, pool } = await import("../src/db");
const { media, member, office, property, user } = await import("../src/db/schema");
const { createAuth } = await import("../src/lib/auth");
const { addPhoto, createListing, localDate, mediaDir, updateListing } = await import("../src/lib/listings");
const { latestSettings } = await import("../src/lib/market-time");
const { CAPABILITIES } = await import("../src/lib/lookups");

/**
 * How each home stands in the database: absent, whole (its gallery is the source
 * photos, in order, each stored file readable and the same), or what is wrong with it.
 */
async function standing(): Promise<{ absent: Home[]; damaged: string[] }> {
  const absent: Home[] = [];
  const damaged: string[] = [];
  for (const h of homes) {
    const parcel = h.fields.ParcelNumber ?? "";
    const expected = sources.get(parcel) ?? [];
    const [listing] = await db
      .select({ key: property.ListingKey, StandardStatus: property.StandardStatus, ListPrice: property.ListPrice, ClosePrice: property.ClosePrice, PostalCode: property.PostalCode })
      .from(property)
      .where(eq(property.ParcelNumber, parcel));
    if (!listing) {
      absent.push(h);
      continue;
    }
    // Every later change must have been applied: a run stopped between two of them leaves an earlier status or price.
    const end = Object.assign({ StandardStatus: h.fields.StandardStatus, ListPrice: h.fields.ListPrice, ClosePrice: h.fields.ClosePrice }, ...(h.then ?? []).map((c) => c.set));
    for (const field of ["StandardStatus", "ListPrice", "ClosePrice"] as const) {
      const is = listing[field] == null ? null : field === "StandardStatus" ? listing[field] : Number(listing[field]);
      const want = end[field] ?? null;
      if (is !== want) damaged.push(`${parcel}: ${field} is ${is}, not ${want}`);
    }
    // A copy loaded before the ZIP codes were corrected to match the pins.
    if (listing.PostalCode !== h.fields.PostalCode) damaged.push(`${parcel}: PostalCode is ${listing.PostalCode}, not ${h.fields.PostalCode}`);
    const photos = await db
      .select({ file: media.OsmlsStoragePath })
      .from(media)
      .where(and(eq(media.ResourceRecordKey, listing.key), eq(media.MediaCategory, "Photo")))
      .orderBy(asc(media.Order));
    if (photos.length !== expected.length) damaged.push(`${parcel}: ${photos.length} of ${expected.length} photos`);
    for (const [i, photo] of photos.entries()) {
      if (!expected[i]) continue;
      const stored = photo.file ? await readFile(path.join(mediaDir(), photo.file)).catch(() => null) : null;
      if (!stored) damaged.push(`${parcel}: photo ${i + 1} (${h.photos[i]}) has no stored file`);
      else if (!stored.equals(expected[i])) damaged.push(`${parcel}: photo ${i + 1} is not ${h.photos[i]}`);
    }
  }
  return { absent, damaged };
}
const RESET = "Run `pnpm db:seed:las-vegas --reset` to delete that database and its photos and load the demo again.";

const before = await standing();
if (before.damaged.length > 0) {
  await pool.end();
  console.error(`Database ${name} holds part of a home (${before.damaged.join("; ")}). Nothing was added.`);
  console.error(RESET);
  process.exit(1);
}
if (before.absent.length === 0) {
  await pool.end();
  console.log(`Database ${name} already holds the whole demo; nothing added.`);
  process.exit(0);
}

const auth = createAuth({ allowSignUp: true });
const [brokerage] =
  (await db.select().from(office).where(eq(office.OfficeMlsId, "LVOFF1001"))).length > 0
    ? await db.select().from(office).where(eq(office.OfficeMlsId, "LVOFF1001"))
    : await db
        .insert(office)
        .values({ OfficeMlsId: "LVOFF1001", OfficeName: "Desert Crest Realty (Demo)", OfficeCity: "Las Vegas", OfficeStateOrProvince: "NV", OfficePhone: "555-0100" })
        .returning();

const people = [
  { first: "Dana", last: "Castillo", id: "LVAG1001", role: "agent", office: brokerage },
  { first: "Robin", last: "Hale", id: "LVST0001", role: "staff", office: null },
] as const;
const actors = [];
for (const p of people) {
  const [already] = await db.select().from(member).where(eq(member.MemberMlsId, p.id));
  if (already) {
    actors.push(already);
    continue;
  }
  const email = `${p.first}.${p.last}@osmls.example`.toLowerCase();
  const fullName = `${p.first} ${p.last}`;
  await auth.api.signUpEmail({ body: { email, password, name: fullName } });
  const [u] = await db.select().from(user).where(eq(user.email, email));
  const [m] = await db
    .insert(member)
    .values({
      MemberMlsId: p.id,
      MemberFirstName: p.first,
      MemberLastName: p.last,
      MemberFullName: fullName,
      MemberEmail: email,
      MemberDirectPhone: "555-0199",
      OfficeKey: p.office?.OfficeKey ?? null,
      OsmlsRole: p.role,
      OsmlsCapabilities: p.role === "staff" ? [...CAPABILITIES] : [],
      MemberStatus: "Active",
      OsmlsUserId: u.id,
    })
    .returning();
  actors.push(m);
}
const [agent] = actors;

const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
const { timeZone } = await latestSettings();

let photoCount = 0;
for (const h of before.absent) {
  const at = ago(h.enteredDaysAgo);
  // Every demo agreement runs for six months from today, so that none ends while the demonstration is being looked at.
  const current: ListingInput = { ...h.fields, ListingContractDate: localDate(at, timeZone), ExpirationDate: localDate(ago(-180), timeZone) };
  const created = await createListing(agent, current, { at });
  // Photos first: once a listing has closed, only MLS staff may change it.
  for (const bytes of sources.get(h.fields.ParcelNumber ?? "") ?? []) {
    await addPhoto(agent, created.ListingKey, bytes);
    photoCount++;
  }
  for (const change of h.then ?? []) {
    Object.assign(current, change.set);
    if (change.set.StandardStatus === "Closed") current.CloseDate = localDate(ago(change.daysAgo), timeZone);
    await updateListing(agent, created.ListingKey, current, null, { at: ago(change.daysAgo) });
  }
  // The history above is dated in the past, and its last change would leave the record's timestamp there too.
  // A data consumer polling on ModificationTimestamp would then never be told of a listing added today.
  await db.update(property).set({ ModificationTimestamp: new Date() }).where(eq(property.ListingKey, created.ListingKey));
  console.log(`Listing ${created.ListingId}: ${h.fields.StreetNumber} ${h.fields.StreetName}, ${current.StandardStatus}, ${h.photos.length} photos.`);
}

const after = await standing();
await pool.end();
if (after.absent.length > 0 || after.damaged.length > 0) {
  console.error(`The demo did not load completely (${[...after.absent.map((h) => `${h.fields.ParcelNumber}: no listing`), ...after.damaged].join("; ")}).`);
  console.error(RESET);
  process.exit(1);
}
console.log(`Database ${name}: added ${before.absent.length} of ${homes.length} listings and ${photoCount} photos; the whole demo is there.`);
console.log("Sign in with dana.castillo@osmls.example (agent) or robin.hale@osmls.example (staff) and DEMO_PASSWORD from .env.");
