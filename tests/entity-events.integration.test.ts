/*
 * The feed's log of changes, against the test database: that a reader which
 * knows nothing of OSMLS but the log and how to fetch a record by its key ends
 * with a true copy of its feed, whatever happened to the listings (scenario
 * O13); that the log's numbers only ever rise and never change; and that a
 * reader is never told of a record that was never its to read.
 */
import { eq, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as feed } from "../src/app/api/reso/[[...path]]/route";
import { db, pool } from "../src/db";
import { dataConsumer, dataRequest, member, type Member, type Property } from "../src/db/schema";
import { createDataConsumer, feedOf, metadataDocument } from "../src/lib/data-exchange";
import { eventTriggerStatements, installEventLog } from "../src/lib/entity-events";
import { addDocument, removeDocument, updateDocument } from "../src/lib/documents";
import { addPhoto, createListing, getListing, orderPhotos, removePhoto, updateListing } from "../src/lib/listings";
import { DOCUMENT_PERMISSIONS } from "../src/lib/lookups";
import { createMember } from "../src/lib/members";
import { createOffice } from "../src/lib/offices";
import { FEED_NAMES, feedView } from "../src/lib/rules/data-exchange";

const run = Date.now();
const ROOT = "http://localhost:3000/api/reso";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
let admin: Member;
let agent: Member;
let pub: string;
let full: string;
let serial = 0;

const get = (path: string, token: string) =>
  feed(new Request(`${ROOT}${path}`, { headers: { Authorization: `Bearer ${token}`, Prefer: "odata.maxpagesize=200" } }), { params: Promise.resolve({ path: path.split("?")[0].split("/").filter(Boolean) }) });
type Row = Record<string, unknown>;
type Event = { EntityEventSequence: number; ResourceName: string; ResourceRecordKey: string };
/** Every record a request finds, following each link to the next page. */
async function all<T = Row>(path: string, token: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  while (next) {
    const response = await get(next, token);
    if (response.status !== 200) throw new Error(`${response.status} for ${next}: ${await response.text()}`);
    const page = (await response.json()) as { value: T[]; "@odata.nextLink"?: string };
    out.push(...page.value);
    const link = page["@odata.nextLink"];
    next = link ? decodeURIComponent(link.slice(link.indexOf("/api/reso") + "/api/reso".length)) : undefined;
  }
  return out;
}
const eventsAfter = (n: number, token: string) => all<Event>(`/EntityEvent?$filter=EntityEventSequence gt ${n}`, token);

const KEYS: Record<string, string> = { Property: "ListingKey", Member: "MemberKey", Office: "OfficeKey", Media: "MediaKey" };
// Worked out when a response is made, so not part of what a copy is compared on.
const without = (row: Row) => Object.fromEntries(Object.entries(row).filter(([name]) => name !== "DaysOnMarket" && name !== "CumulativeDaysOnMarket"));

/**
 * A reader that keeps a copy of one feed, as the guide for feed readers tells
 * one to. It uses the log and fetching by key, and nothing else: it never asks
 * what changed by time, and never reads a whole resource to compare.
 */
class Reader {
  last = 0;
  copy: Record<string, Map<string, Row>> = { Property: new Map(), Member: new Map(), Office: new Map(), Media: new Map() };
  seen: Event[] = [];
  constructor(private token: string) {}

  async follow() {
    const events = await eventsAfter(this.last, this.token);
    this.seen.push(...events);
    for (const resource of Object.keys(KEYS)) {
      const keys = [...new Set(events.filter((e) => e.ResourceName === resource).map((e) => e.ResourceRecordKey))];
      for (let i = 0; i < keys.length; i += 40) {
        const asked = keys.slice(i, i + 40);
        const found = await all(`/${resource}?$filter=${asked.map((k) => `${KEYS[resource]} eq '${k}'`).join(" or ")}`, this.token);
        const have = new Map(found.map((r) => [String(r[KEYS[resource]]), without(r)]));
        for (const key of asked) {
          if (have.has(key)) this.copy[resource].set(key, have.get(key)!);
          else {
            // Asked for and not given: it is no longer this reader's to hold.
            this.copy[resource].delete(key);
            // A listing's photos go with it.
            if (resource === "Property") for (const [mediaKey, m] of this.copy.Media) if (m.ResourceRecordKey === key) this.copy.Media.delete(mediaKey);
          }
        }
      }
    }
    if (events.length) this.last = events[events.length - 1].EntityEventSequence;
  }

  holds = (resource: string) => Object.fromEntries([...this.copy[resource]].sort(([a], [b]) => a.localeCompare(b)));
}

/** What the feed carries now, read whole. */
const truth = async (resource: string, token: string) =>
  Object.fromEntries((await all(`/${resource}`, token)).map((r) => [String(r[KEYS[resource]]), without(r)] as const).sort(([a], [b]) => a.localeCompare(b)));
async function expectTrueCopies(readers: Record<string, Reader>, tokens: Record<string, string>, when: string) {
  for (const name of Object.keys(readers)) {
    await readers[name].follow();
    for (const resource of Object.keys(KEYS)) expect(readers[name].holds(resource), `${name} ${resource} ${when}`).toEqual(await truth(resource, tokens[name]));
  }
}

const fields = (city: string, changes: Record<string, string> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31",
  StreetNumber: String(++serial), StreetName: `Event Rd ${run}`, City: city, StateOrProvince: "WA", PostalCode: "98987", BedroomsTotal: "3", BathroomsTotalInteger: "2", ...changes,
});
const edit = async (listing: Property, changes: Record<string, string>, by: Member) => {
  const now = (await getListing(listing.ListingKey, by))!.listing;
  await updateListing(by, listing.ListingKey, {
    StandardStatus: now.StandardStatus, PropertyType: now.PropertyType, ListPrice: String(now.ListPrice), ListingContractDate: now.ListingContractDate,
    StreetNumber: now.StreetNumber, StreetName: now.StreetName, City: now.City, StateOrProvince: now.StateOrProvince, PostalCode: now.PostalCode,
    BedroomsTotal: String(now.BedroomsTotal), BathroomsTotalInteger: String(now.BathroomsTotalInteger),
    // As the form sends them: how the seller's instructions stood when it was opened.
    OsmlsSeenByWas: now.OsmlsSeenBy, InternetAddressDisplayYNWas: now.InternetAddressDisplayYN ? "yes" : "no", ...changes,
  });
};
const rowsFor = async (key: string) => (await db.execute(sql`select "ResourceName", "OsmlsFeeds" from "OsmlsEntityEvent" where "ResourceRecordKey" = ${key} order by "OsmlsEventKey"`)).rows as { ResourceName: string; OsmlsFeeds: string[] }[];

beforeAll(async () => {
  const members = await db.select().from(member);
  admin = members.find((m) => m.MemberMlsId === "ST0001")!;
  agent = members.find((m) => m.MemberMlsId === "AG1001")!;
  pub = (await createDataConsumer(admin, { name: `Events ${run} public`, feed: "public" })).token;
  full = (await createDataConsumer(admin, { name: `Events ${run} full`, feed: "full" })).token;
});
afterAll(async () => {
  const mine = (await db.select().from(dataConsumer).where(like(dataConsumer.ConsumerName, `Events ${run}%`))).map((c) => c.ConsumerKey);
  for (const key of mine) await db.delete(dataRequest).where(eq(dataRequest.ConsumerKey, key));
  await db.delete(dataConsumer).where(like(dataConsumer.ConsumerName, `Events ${run}%`));
  await db.update(member).set({ MemberStatus: "Inactive" }).where(like(member.MemberMlsId, `EV${run}-%`));
  await pool.end();
});

describe("the log as a feed describes it", () => {
  it("is a resource of both feeds with the standard's three fields, and nothing of how OSMLS keeps it", () => {
    for (const name of FEED_NAMES) {
      const resource = feedOf({ Feed: name }).resource("EntityEvent")!;
      expect(resource.fields.map((f) => f.name)).toEqual(["EntityEventSequence", "ResourceName", "ResourceRecordKey"]);
      expect(metadataDocument(feedOf({ Feed: name }))).toContain(`<Property Name="EntityEventSequence" Type="Edm.Int64" Nullable="false"/>`);
      // Each feed is given its own rows and no others.
      expect(resource.only).toContain(`'${name}' = any("OsmlsFeeds")`);
    }
  });

  it("is written by triggers made from the feeds' own conditions, which are the ones installed", async () => {
    const statements = eventTriggerStatements().join("\n");
    for (const name of FEED_NAMES) for (const resource of ["Property", "Member", "Office", "Media"]) expect(statements).toContain(`(${feedView(name).resource(resource)!.only ?? "true"})`);
    // Installing again changes nothing: the functions in the database are those this code would make.
    const installed = async () => (await db.execute(sql`select proname, prosrc from pg_proc where proname like 'osmls_%' order by proname`)).rows;
    const before = await installed();
    expect(before.length).toBeGreaterThanOrEqual(9);
    await installEventLog();
    expect(await installed()).toEqual(before);
    const triggers = (await db.execute(sql`select event_object_table as t from information_schema.triggers where trigger_name = 'osmls_log_changes' group by 1 order by 1`)).rows.map((r) => r.t);
    expect(triggers).toEqual(["Media", "Member", "Office", "Property"]);
  });
});

describe("a reader following the log (scenario O13)", () => {
  it("holds a true copy of its feed after everything a listing can go through", async () => {
    const readers = { public: new Reader(pub), full: new Reader(full) };
    const tokens = { public: pub, full };
    // From the beginning of the log: a reader that has never read comes to hold everything its feed carries.
    await expectTrueCopies(readers, tokens, "from the beginning");
    expect(readers.public.copy.Property.size).toBeGreaterThan(0);

    // An office and an agent of their own, in the public feed only while a listing of theirs is.
    const city = `Events${run}`;
    const office = await createOffice(admin, { name: `Events Office ${run}`, officeId: `EO${run}`, phone: "", mainOfficeKey: "" });
    const its = (await createMember(admin, { firstName: "Event", lastName: `Agent${run}`, email: `event-${run}@osmls.example`, memberId: `EV${run}-1`, role: "agent", officeKey: office.OfficeKey, phone: "" })).member;
    await expectTrueCopies(readers, tokens, "after an office and an agent with no listing");
    expect(readers.public.copy.Member.has(its.MemberKey)).toBe(false);
    expect(readers.full.copy.Member.has(its.MemberKey)).toBe(true);

    const listing = await createListing(its, fields(city, { Latitude: "25.123456", Longitude: "85.123456" }));
    const first = await addPhoto(its, listing.ListingKey, png);
    const second = await addPhoto(its, listing.ListingKey, png);
    await expectTrueCopies(readers, tokens, "after a new listing with photos");
    expect(readers.public.copy.Property.has(listing.ListingKey)).toBe(true);
    expect([readers.public.copy.Member.has(its.MemberKey), readers.public.copy.Office.has(office.OfficeKey), readers.public.copy.Media.size > 1]).toEqual([true, true, true]);

    await edit(listing, { ListPrice: "489000", Latitude: "25.123456", Longitude: "85.123456" }, its);
    await expectTrueCopies(readers, tokens, "after a price change");
    expect(readers.public.copy.Property.get(listing.ListingKey)!.ListPrice).toBe(489000);

    await orderPhotos(its, listing.ListingKey, [second.MediaKey, first.MediaKey], [[first.MediaKey, second.MediaKey]]);
    await expectTrueCopies(readers, tokens, "after the photos are put in another order");
    await removePhoto(its, first.MediaKey);
    await expectTrueCopies(readers, tokens, "after a photo is removed");
    expect(readers.public.copy.Media.has(first.MediaKey)).toBe(false);

    await edit(listing, { InternetAddressDisplayYN: "no", Latitude: "25.123456", Longitude: "85.123456" }, its);
    await expectTrueCopies(readers, tokens, "after the address is withheld");
    expect(readers.public.copy.Property.get(listing.ListingKey)).toMatchObject({ UnparsedAddress: null, Latitude: null });
    expect(readers.full.copy.Property.get(listing.ListingKey)).toMatchObject({ Latitude: 25.123456, InternetAddressDisplayYN: false });

    // The seller withdraws it from the public: the listing, its photo, and its agent and office with it.
    await edit(listing, { OsmlsSeenBy: "Members only", Latitude: "25.123456", Longitude: "85.123456" }, its);
    await expectTrueCopies(readers, tokens, "after the listing is kept from the public");
    expect([readers.public.copy.Property.has(listing.ListingKey), readers.public.copy.Media.has(second.MediaKey), readers.public.copy.Member.has(its.MemberKey), readers.public.copy.Office.has(office.OfficeKey)]).toEqual([false, false, false, false]);
    expect(readers.full.copy.Property.get(listing.ListingKey)).toMatchObject({ InternetEntireListingDisplayYN: false });

    // While it is out of the public feed, what happens to it is not the public reader's to know.
    const publicSaw = readers.public.seen.length;
    await edit(listing, { ListPrice: "479000", Latitude: "25.123456", Longitude: "85.123456" }, its);
    await addPhoto(its, listing.ListingKey, png);
    await expectTrueCopies(readers, tokens, "after changes to a listing kept from the public");
    expect(readers.public.seen.length).toBe(publicSaw);

    await edit(listing, { OsmlsSeenBy: "Everyone", InternetAddressDisplayYN: "yes", Latitude: "25.123456", Longitude: "85.123456" }, its);
    await expectTrueCopies(readers, tokens, "after the seller relents");
    expect(readers.public.copy.Property.get(listing.ListingKey)).toMatchObject({ ListPrice: 479000, UnparsedAddress: listing.UnparsedAddress });
    expect([readers.public.copy.Member.has(its.MemberKey), readers.public.copy.Office.has(office.OfficeKey)]).toEqual([true, true]);
    expect([...readers.public.copy.Media.values()].filter((m) => m.ResourceRecordKey === listing.ListingKey)).toHaveLength(2);

    // It leaves the market: out of the public feed by its status, still in the full one.
    await edit(listing, { StandardStatus: "Canceled", Latitude: "25.123456", Longitude: "85.123456" }, its);
    await expectTrueCopies(readers, tokens, "after the listing is canceled");
    expect([readers.public.copy.Property.has(listing.ListingKey), readers.full.copy.Property.has(listing.ListingKey)]).toEqual([false, true]);

    // Its agent is renamed and then leaves the feed's agents altogether.
    await db.update(member).set({ MemberFullName: `Renamed Agent${run}` }).where(eq(member.MemberKey, its.MemberKey));
    await expectTrueCopies(readers, tokens, "after an agent is renamed");
    expect(readers.full.copy.Member.get(its.MemberKey)!.MemberFullName).toBe(`Renamed Agent${run}`);

    // Every number the readers were given rose, and reading the log again gives the same rows.
    for (const reader of Object.values(readers)) {
      const numbers = reader.seen.map((e) => e.EntityEventSequence);
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
      expect(new Set(numbers).size).toBe(numbers.length);
    }
    expect(await eventsAfter(0, pub)).toEqual(readers.public.seen);
    expect(await eventsAfter(0, full)).toEqual(readers.full.seen);
    // One row by its number is the same row.
    const sample = readers.public.seen[readers.public.seen.length - 1];
    expect(await (await get(`/EntityEvent(${sample.EntityEventSequence})`, pub)).json()).toMatchObject(sample);
  }, 120_000);
});

describe("what a reader is never told", () => {
  it("nothing of a listing that was never in its feed, and of one that was, only until it has seen it go", async () => {
    const city = `Never${run}`;
    const comingSoon = await createListing(agent, fields(city, { StandardStatus: "Coming Soon" }));
    await addPhoto(agent, comingSoon.ListingKey, png);
    await edit(comingSoon, { ListPrice: "510000" }, agent);
    // Members only from the day it was entered.
    const kept = await createListing(agent, fields(city, { OsmlsSeenBy: "Members only" }));
    const keptPhoto = await addPhoto(agent, kept.ListingKey, png);
    await edit(kept, { ListPrice: "520000" }, agent);

    const publicKeys = new Set((await eventsAfter(0, pub)).map((e) => e.ResourceRecordKey));
    const fullKeys = new Set((await eventsAfter(0, full)).map((e) => e.ResourceRecordKey));
    for (const key of [comingSoon.ListingKey, kept.ListingKey, keptPhoto.MediaKey]) expect([publicKeys.has(key), fullKeys.has(key)], key).toEqual([false, true]);
    // Asking the log itself cannot find them either.
    for (const filter of [`ResourceRecordKey eq '${kept.ListingKey}'`, `ResourceName eq 'Property' and ResourceRecordKey eq '${comingSoon.ListingKey}'`]) {
      expect(await all(`/EntityEvent?$filter=${filter}`, pub), filter).toEqual([]);
      expect((await (await get(`/EntityEvent?$filter=${filter}&$count=true`, pub)).json())["@odata.count"], filter).toBe(0);
    }

    // Filed for its brokerage alone from the start: no row at all, for anyone, whatever is done to it.
    const { rows: [filed] } = await db.execute(sql`
      insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate", "StreetNumber", "StreetName", "City", "StateOrProvince", "PostalCode",
        "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger", "ListAgentKey", "ListOfficeKey", "OsmlsBrokerageKey", "OsmlsSeenBy")
      select 'Active', 'Residential', 700000, 700000, '2026-01-05', '9', 'Filed Ln', ${city}, 'WA', '98987', 'x', 3, 2, "ListAgentKey", "ListOfficeKey", "OsmlsBrokerageKey", 'Listing brokerage only'
      from "Property" where "ListingKey" = ${kept.ListingKey} returning "ListingKey"`);
    const filedKey = String(filed.ListingKey);
    await db.execute(sql`update "Property" set "ListPrice" = 710000 where "ListingKey" = ${filedKey}`);
    expect(await rowsFor(filedKey)).toEqual([]);
    // Once it is let out to members, the full feed is told, and still not the public one.
    await db.execute(sql`update "Property" set "OsmlsSeenBy" = 'Members only' where "ListingKey" = ${filedKey}`);
    expect((await rowsFor(filedKey)).map((r) => r.OsmlsFeeds)).toEqual([["full"]]);
    // And withdrawn again: the full feed, which had it, is told once more, and then no more.
    await db.execute(sql`update "Property" set "OsmlsSeenBy" = 'Listing brokerage only' where "ListingKey" = ${filedKey}`);
    await db.execute(sql`update "Property" set "ListPrice" = 720000 where "ListingKey" = ${filedKey}`);
    expect((await rowsFor(filedKey)).map((r) => r.OsmlsFeeds)).toEqual([["full"], ["full"]]);
    expect((await get(`/Property('${filedKey}')`, full)).status).toBe(404);
  });

  it("nothing of a listing's documents, whatever the listing does and whoever may open them", async () => {
    const listing = await createListing(agent, fields(`Documents${run}`));
    const photo = await addPhoto(agent, listing.ListingKey, png);
    const documents = [];
    for (const permission of DOCUMENT_PERMISSIONS) documents.push(await addDocument(agent, listing.ListingKey, { bytes: pdf, name: `Disclosure ${permission}.pdf`, permission }));
    // The listing leaves the public feed and returns, leaves both feeds and returns, and is changed.
    await edit(listing, { OsmlsSeenBy: "Members only" }, agent);
    await edit(listing, { OsmlsSeenBy: "Everyone" }, agent);
    await db.execute(sql`update "Property" set "OsmlsSeenBy" = 'Listing brokerage only' where "ListingKey" = ${listing.ListingKey}`);
    await db.execute(sql`update "Property" set "OsmlsSeenBy" = 'Everyone' where "ListingKey" = ${listing.ListingKey}`);
    for (const document of documents) await updateDocument(agent, document.MediaKey, { name: "Renamed.pdf", permission: document.Permission });
    await removeDocument(agent, documents[0].MediaKey);
    await edit(listing, { StandardStatus: "Canceled" }, agent);

    // Its photo was logged each time it came and went, for both feeds.
    expect((await rowsFor(photo.MediaKey)).length).toBeGreaterThan(4);
    // No row names a document, in the log as it is kept or as either feed gives it.
    for (const document of documents) {
      expect(await rowsFor(document.MediaKey), document.Permission ?? "").toEqual([]);
      for (const token of [pub, full]) expect(await all(`/EntityEvent?$filter=ResourceRecordKey eq '${document.MediaKey}'`, token)).toEqual([]);
    }
    // Nor does any row for Media, anywhere in the log, name anything but a photo of a listing.
    const strays = await db.execute(sql`
      select e."ResourceRecordKey" from "OsmlsEntityEvent" e join "Media" m on m."MediaKey"::text = e."ResourceRecordKey"
      where e."ResourceName" = 'Media' and not (m."MediaCategory" = 'Photo' and m."ResourceName" = 'Property')`);
    expect(strays.rows).toEqual([]);
  });

  it("a row about a record that has gone says no more than its key, which then finds nothing", async () => {
    const listing = await createListing(agent, fields(`Gone${run}`));
    await edit(listing, { OsmlsSeenBy: "Members only" }, agent);
    const rows = await all<Event>(`/EntityEvent?$filter=ResourceRecordKey eq '${listing.ListingKey}'`, pub);
    // It was the public reader's, so it is told: once when made, once when withdrawn.
    expect(rows.map((r) => Object.keys(r).sort())).toEqual([["EntityEventSequence", "ResourceName", "ResourceRecordKey"], ["EntityEventSequence", "ResourceName", "ResourceRecordKey"]]);
    const gone = await get(`/Property('${listing.ListingKey}')`, pub);
    const never = await get(`/Property('00000000-0000-4000-8000-000000000000')`, pub);
    expect(gone.status).toBe(404);
    expect(await gone.text()).toBe((await never.text()).replaceAll("00000000-0000-4000-8000-000000000000", listing.ListingKey));
    // Nothing OSMLS keeps about a row for itself is served, or can be asked for.
    for (const name of ["OsmlsFeeds", "OsmlsEventKey", "OsmlsEventTimestamp"]) expect((await get(`/EntityEvent?$select=${name}`, full)).status, name).toBe(400);
  });
});

describe("the log's numbers", () => {
  it("a change that ends after a later one began is numbered after it, so no reader is passed by", async () => {
    const slow = await createListing(agent, fields(`Order${run}`));
    const quick = await createListing(agent, fields(`Order${run}`));
    const before = (await eventsAfter(0, full)).at(-1)!.EntityEventSequence;

    // One change is begun and left open while another is made and read.
    const open = await pool.connect();
    try {
      await open.query("begin");
      await open.query(`update "Property" set "ListPrice" = 501000, "ModificationTimestamp" = now() where "ListingKey" = $1`, [slow.ListingKey]);
      await edit(quick, { ListPrice: "502000" }, agent);
      const first = await eventsAfter(before, full);
      expect(first.map((e) => e.ResourceRecordKey)).toEqual([quick.ListingKey]);
      await open.query("commit");
      const then = await eventsAfter(first[0].EntityEventSequence, full);
      // Had the open change been numbered when it was written, it would lie below what the reader had already read, and be missed.
      expect(then.map((e) => e.ResourceRecordKey)).toEqual([slow.ListingKey]);
    } finally {
      open.release();
    }
  });

  it("are given once however many readers ask at the same moment", async () => {
    const listings = await Promise.all(Array.from({ length: 6 }, () => createListing(agent, fields(`Many${run}`))));
    const before = (await eventsAfter(0, full)).at(-1)!.EntityEventSequence;
    await Promise.all(listings.map((l, i) => edit(l, { ListPrice: String(600000 + i) }, agent)));
    const readings = await Promise.all(Array.from({ length: 8 }, (_, i) => eventsAfter(before, i % 2 ? pub : full)));
    for (const reading of readings) {
      expect(reading.map((e) => e.ResourceRecordKey).sort()).toEqual(listings.map((l) => l.ListingKey).sort());
      expect(reading).toEqual(readings[0]);
    }
    expect((await db.execute(sql`select count(*)::int as n from "OsmlsEntityEvent" where "EntityEventSequence" is null`)).rows[0].n).toBe(0);
  });

  it("order the log when nothing else is asked, and a page link carries on from a number", async () => {
    const some = await all<Event>("/EntityEvent?$top=5", full);
    expect(some.map((e) => e.EntityEventSequence)).toEqual([1, 2, 3, 4, 5]);
    const paged: number[] = [];
    let next: string | undefined = "/EntityEvent?$top=12&$select=EntityEventSequence";
    while (next) {
      const page = (await (await feed(new Request(`${ROOT}${next}`, { headers: { Authorization: `Bearer ${full}`, Prefer: "odata.maxpagesize=5" } }), { params: Promise.resolve({ path: ["EntityEvent"] }) })).json()) as { value: Event[]; "@odata.nextLink"?: string };
      paged.push(...page.value.map((e) => e.EntityEventSequence));
      const link = page["@odata.nextLink"];
      next = link ? decodeURIComponent(link.slice(link.indexOf("/api/reso") + "/api/reso".length)) : undefined;
    }
    // Past nine, where an order by the text of a number would go wrong.
    expect(paged).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
});

describe("an installation that had records before it had the log", () => {
  it("is given a log that begins with every record each feed carries, so a reader from the beginning holds everything", async () => {
    // As on upgrade: the records are there and the log is empty.
    await db.execute(sql`truncate "OsmlsEntityEvent" restart identity`);
    await installEventLog();
    const readers = { public: new Reader(pub), full: new Reader(full) };
    await expectTrueCopies(readers, { public: pub, full }, "from a log first filled on upgrade");
    expect(readers.public.copy.Property.size).toBeGreaterThan(0);
    expect(readers.full.copy.Property.size).toBeGreaterThan(readers.public.copy.Property.size);
    // What a listing names comes before it, and its photos after.
    const order = readers.full.seen.map((e) => e.ResourceName);
    expect([order.lastIndexOf("Office") < order.indexOf("Member"), order.lastIndexOf("Member") < order.indexOf("Property"), order.lastIndexOf("Property") < order.indexOf("Media")]).toEqual([true, true, true]);
    // One row for a record, and none for a document or for anything a feed does not carry.
    const keys = readers.full.seen.map((e) => e.ResourceRecordKey);
    expect(new Set(keys).size).toBe(keys.length);
    const documents = (await db.execute(sql`select count(*)::int as n from "OsmlsEntityEvent" e join "Media" m on m."MediaKey"::text = e."ResourceRecordKey" where m."MediaCategory" <> 'Photo'`)).rows[0].n;
    expect(documents).toBe(0);
    // Filled once: installing again adds nothing.
    const rows = async () => (await db.execute(sql`select count(*)::int as n from "OsmlsEntityEvent"`)).rows[0].n;
    const filled = await rows();
    await installEventLog();
    expect(await rows()).toBe(filled);
  }, 60_000);
});
