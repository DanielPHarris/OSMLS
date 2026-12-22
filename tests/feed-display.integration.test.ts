/*
 * The seller's instructions in the two feeds, against the test database: what
 * each feed carries of a listing kept to members, one filed for its brokerage
 * alone, and one whose address is withheld; and that what a feed does not give
 * cannot be found out sideways, by a filter, a sort, a count, a lookup, a photo
 * address saved earlier, or the agent and office it would bring with it.
 */
import { eq, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as feed } from "../src/app/api/reso/[[...path]]/route";
import { GET as photoRoute } from "../src/app/api/reso-photo/[key]/route";
import { db, pool } from "../src/db";
import { dataConsumer, dataRequest, member, type Member, type Property } from "../src/db/schema";
import { createDataConsumer, feedOf, metadataDocument } from "../src/lib/data-exchange";
import { addPhoto, createListing, getListing, updateListing } from "../src/lib/listings";
import { createMember } from "../src/lib/members";
import { createOffice } from "../src/lib/offices";

const run = Date.now();
const ROOT = "http://localhost:3000/api/reso";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const STREET = `Kept Ct ${run}`;
let admin: Member;
let agent: Member;
let pub: string;
let full: string;
let serial = 0;

const get = (path: string, token: string, pageSize = 200) =>
  feed(new Request(`${ROOT}${path}`, { headers: { Authorization: `Bearer ${token}`, Prefer: `odata.maxpagesize=${pageSize}` } }), { params: Promise.resolve({ path: path.split("?")[0].split("/").filter(Boolean) }) });
const getPhoto = (key: string, token: string) =>
  photoRoute(new Request(`http://localhost:3000/api/reso-photo/${key}`, { headers: { Authorization: `Bearer ${token}` } }), { params: Promise.resolve({ key }) });
type Row = Record<string, unknown> & { ListingKey: string };
const read = async (path: string, token: string) => (await (await get(path, token)).json()).value as Row[];
const keys = async (path: string, token: string) => (await read(path, token)).map((r) => r.ListingKey);
const one = (listing: Property, token: string) => get(`/Property('${listing.ListingKey}')`, token);
/** A link to the next page, as a path this test can ask for. */
const after = (link: string | undefined) => (link ? decodeURIComponent(link.slice(link.indexOf("/api/reso") + "/api/reso".length)) : undefined);
const count = async (path: string, token: string) => (await (await get(`${path}${path.includes("?") ? "&" : "?"}$count=true&$top=1`, token)).json())["@odata.count"] as number;

const fields = (city: string, changes: Record<string, string> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31",
  StreetNumber: String(++serial), StreetName: STREET, City: city, StateOrProvince: "WA", PostalCode: "98986", BedroomsTotal: "3", BathroomsTotalInteger: "2", ...changes,
});
const make = (city: string, changes: Record<string, string> = {}, by: Member = agent) => createListing(by, fields(city, changes));
/** The listing as its form would send it back, with some answers changed. */
const edit = async (listing: Property, changes: Record<string, string>, by: Member = agent) => {
  const now = (await getListing(listing.ListingKey, by))!.listing;
  await updateListing(by, listing.ListingKey, {
    StandardStatus: now.StandardStatus, PropertyType: now.PropertyType, ListPrice: String(now.ListPrice), ListingContractDate: now.ListingContractDate,
    StreetNumber: now.StreetNumber, StreetName: now.StreetName, City: now.City, StateOrProvince: now.StateOrProvince, PostalCode: now.PostalCode,
    BedroomsTotal: String(now.BedroomsTotal), BathroomsTotalInteger: String(now.BathroomsTotalInteger),
    // As the form sends them: how the seller's instructions stood when it was opened.
    OsmlsSeenByWas: now.OsmlsSeenBy, InternetAddressDisplayYNWas: now.InternetAddressDisplayYN ? "yes" : "no",
    ...(now.Latitude != null ? { Latitude: String(now.Latitude), Longitude: String(now.Longitude) } : {}),
    ...changes,
  });
};
/** Filed for its brokerage alone. Not yet offered at entry, so it is set where it is stored. */
const fileInConfidence = (listing: Property) => db.execute(sql`update "Property" set "OsmlsSeenBy" = 'Listing brokerage only' where "ListingKey" = ${listing.ListingKey}`);

beforeAll(async () => {
  const members = await db.select().from(member);
  admin = members.find((m) => m.MemberMlsId === "ST0001")!;
  agent = members.find((m) => m.MemberMlsId === "AG1001")!;
  pub = (await createDataConsumer(admin, { name: `Display ${run} public`, feed: "public" })).token;
  full = (await createDataConsumer(admin, { name: `Display ${run} full`, feed: "full" })).token;
});
afterAll(async () => {
  const mine = (await db.select().from(dataConsumer).where(like(dataConsumer.ConsumerName, `Display ${run}%`))).map((c) => c.ConsumerKey);
  for (const key of mine) await db.delete(dataRequest).where(eq(dataRequest.ConsumerKey, key));
  await db.delete(dataConsumer).where(like(dataConsumer.ConsumerName, `Display ${run}%`));
  await db.update(member).set({ MemberStatus: "Inactive" }).where(like(member.MemberMlsId, `DF${run}-%`));
  await pool.end();
});

describe("what the feeds say of the seller's instructions", () => {
  it("the full feed carries both as the Data Dictionary's yes-or-no fields, and the public feed only the one about the address", () => {
    const names = (feedName: "full" | "public") => feedOf({ Feed: feedName }).resource("Property")!.fields.map((f) => f.name);
    expect(names("full")).toEqual(expect.arrayContaining(["InternetEntireListingDisplayYN", "InternetAddressDisplayYN"]));
    expect(names("public")).toContain("InternetAddressDisplayYN");
    expect(names("public")).not.toContain("InternetEntireListingDisplayYN");
    expect(metadataDocument(feedOf({ Feed: "full" }))).toContain(`<Property Name="InternetEntireListingDisplayYN" Type="Edm.Boolean"/>`);
    // Nothing of OSMLS's own name for it is served.
    expect(JSON.stringify(names("full"))).not.toContain("OsmlsSeenBy");
  });

  it("marks each listing in the full feed, and can be asked and sorted by the marks", async () => {
    const city = `Marks${run}`;
    const open = await make(city);
    const kept = await make(city, { OsmlsSeenBy: "Members only" });
    const noAddress = await make(city, { InternetAddressDisplayYN: "no" });
    const rows = await read(`/Property?$filter=City eq '${city}'&$select=ListingKey,InternetEntireListingDisplayYN,InternetAddressDisplayYN,UnparsedAddress`, full);
    const marks = (l: Property) => {
      const r = rows.find((x) => x.ListingKey === l.ListingKey)!;
      return [r.InternetEntireListingDisplayYN, r.InternetAddressDisplayYN];
    };
    expect([marks(open), marks(kept), marks(noAddress)]).toEqual([[true, true], [false, true], [true, false]]);
    // The whole record: a reader of it has the address, and is told not to display it.
    expect(rows.find((x) => x.ListingKey === noAddress.ListingKey)!.UnparsedAddress).toContain(STREET);

    expect(await keys(`/Property?$filter=City eq '${city}' and InternetEntireListingDisplayYN eq false`, full)).toEqual([kept.ListingKey]);
    expect(await keys(`/Property?$filter=City eq '${city}' and InternetAddressDisplayYN ne true`, full)).toEqual([noAddress.ListingKey]);
    // Sorted by a mark and read a record at a time, every listing comes once.
    const paged: string[] = [];
    let next: string | undefined = `/Property?$filter=City eq '${city}'&$orderby=InternetEntireListingDisplayYN desc&$select=ListingKey`;
    while (next) {
      const page = (await (await get(next, full, 1)).json()) as { value: Row[]; "@odata.nextLink"?: string };
      paged.push(...page.value.map((r) => r.ListingKey));
      next = after(page["@odata.nextLink"]);
    }
    expect(paged).toHaveLength(3);
    expect(paged.at(-1)).toBe(kept.ListingKey);
    expect((await get(`/Property?$filter=InternetAddressDisplayYN eq 'no'`, full)).status).toBe(400);
  });
});

describe("a listing kept to members, in the public feed", () => {
  it("is not there, by any way of asking, and brings nothing with it", async () => {
    const city = `Kept${run}`;
    // An office and agent of its own, so that nothing else puts them in the feed.
    const office = await createOffice(admin, { name: `Display Office ${run}`, officeId: `DO${run}`, phone: "", mainOfficeKey: "" });
    const its = (await createMember(admin, { firstName: "Kept", lastName: `Agent${run}`, email: `kept-${run}@osmls.example`, memberId: `DF${run}-1`, role: "agent", officeKey: office.OfficeKey, phone: "" })).member;
    const before = await count("/Property", pub);
    const kept = await make(city, { OsmlsSeenBy: "Members only", ListPrice: "123457", Latitude: "21.123456", Longitude: "81.123456" }, its);
    const photo = await addPhoto(its, kept.ListingKey, png);

    expect((await one(kept, pub)).status).toBe(404);
    expect(await count("/Property", pub)).toBe(before);
    for (const filter of [`City eq '${city}'`, "ListPrice eq 123457", "Latitude eq 21.123456", `ListAgentKey eq '${its.MemberKey}'`, `ListingId eq '${kept.ListingId}'`, "StandardStatus eq 'Active' and ListPrice lt 123458 and ListPrice gt 123456"])
      expect(await keys(`/Property?$filter=${filter}`, pub), filter).toEqual([]);
    // Its photo: no record, and no file, even by an address a reader might have kept.
    expect(await read(`/Media?$filter=ResourceRecordKey eq '${kept.ListingKey}'`, pub)).toEqual([]);
    expect((await getPhoto(photo.MediaKey, pub)).status).toBe(404);
    // Its agent, its office and its city are not in the feed on its account.
    expect(await read(`/Member?$filter=MemberKey eq '${its.MemberKey}'`, pub)).toEqual([]);
    expect(await read(`/Office?$filter=OfficeKey eq '${office.OfficeKey}'`, pub)).toEqual([]);
    expect(await read(`/Lookup?$filter=LookupName eq 'City' and LookupValue eq '${city}'`, pub)).toEqual([]);

    // The full feed has all of it, marked.
    expect((await (await one(kept, full)).json()).InternetEntireListingDisplayYN).toBe(false);
    expect((await getPhoto(photo.MediaKey, full)).status).toBe(200);
  });

  it("leaves the feed when the seller withdraws it and returns when the seller relents, photos and all", async () => {
    const city = `ThereAndBack${run}`;
    const listing = await make(city);
    const photo = await addPhoto(agent, listing.ListingKey, png);
    const seen = async () => ({ byKey: (await one(listing, pub)).status, listed: (await keys(`/Property?$filter=City eq '${city}'`, pub)).length, photo: (await getPhoto(photo.MediaKey, pub)).status, media: (await read(`/Media?$filter=ResourceRecordKey eq '${listing.ListingKey}'`, pub)).length });
    const there = { byKey: 200, listed: 1, photo: 200, media: 1 };
    const gone = { byKey: 404, listed: 0, photo: 404, media: 0 };
    expect(await seen()).toEqual(there);
    await edit(listing, { OsmlsSeenBy: "Members only" });
    expect(await seen()).toEqual(gone);
    // Gone answers exactly as a key that was never a listing does.
    const never = await get(`/Property('00000000-0000-4000-8000-000000000000')`, pub);
    expect(await (await one(listing, pub)).text()).toBe((await never.text()).replaceAll("00000000-0000-4000-8000-000000000000", listing.ListingKey));
    await edit(listing, { OsmlsSeenBy: "Everyone" });
    expect(await seen()).toEqual(there);
  });
});

describe("a listing filed for its brokerage alone", () => {
  it("is in neither feed, nor its photos", async () => {
    const city = `Filed${run}`;
    const listing = await make(city);
    const photo = await addPhoto(agent, listing.ListingKey, png);
    expect((await one(listing, full)).status).toBe(200);
    const before = { pub: await count("/Property", pub), full: await count("/Property", full) };
    await fileInConfidence(listing);
    for (const token of [pub, full]) {
      expect((await one(listing, token)).status).toBe(404);
      expect(await keys(`/Property?$filter=City eq '${city}'`, token)).toEqual([]);
      expect(await read(`/Media?$filter=ResourceRecordKey eq '${listing.ListingKey}'`, token)).toEqual([]);
      expect((await getPhoto(photo.MediaKey, token)).status).toBe(404);
      expect(await read(`/Lookup?$filter=LookupName eq 'City' and LookupValue eq '${city}'`, token)).toEqual([]);
    }
    expect({ pub: await count("/Property", pub), full: await count("/Property", full) }).toEqual({ pub: before.pub - 1, full: before.full - 1 });
  });
});

describe("an address withheld, in the public feed", () => {
  it("the listing is there without its address, its pin, or the last four digits of its ZIP code", async () => {
    const city = `NoAddress${run}`;
    const listing = await make(city, { InternetAddressDisplayYN: "no", PostalCode: "98986-1234", Latitude: "22.123456", Longitude: "82.123456" });
    const photo = await addPhoto(agent, listing.ListingKey, png);
    const row = await (await one(listing, pub)).json();
    expect(row).toMatchObject({ UnparsedAddress: null, Latitude: null, Longitude: null, PostalCode: "98986", City: city, StateOrProvince: "WA", InternetAddressDisplayYN: false });
    expect(JSON.stringify(row)).not.toContain(STREET);
    expect(JSON.stringify(row)).not.toContain("1234");
    // The listing is shown, so its photos are.
    expect((await getPhoto(photo.MediaKey, pub)).status).toBe(200);
    // The full feed has the address, and says not to display it.
    expect(await (await one(listing, full)).json()).toMatchObject({ UnparsedAddress: listing.UnparsedAddress, Latitude: 22.123456, PostalCode: "98986-1234", InternetAddressDisplayYN: false });
  });

  it("cannot be found out by asking for it, by sorting on it, or by counting", async () => {
    const city = `Sideways${run}`;
    const withheld = await make(city, { InternetAddressDisplayYN: "no", PostalCode: "98986-1234", Latitude: "23.123456", Longitude: "83.123456" });
    const noPin = await make(city);
    const pinned = await make(city, { Latitude: "23.5", Longitude: "83.5" });
    const inCity = `City eq '${city}'`;
    // Every way of asking for the address or the pin finds what a listing with neither would.
    for (const filter of [
      `UnparsedAddress eq '${withheld.UnparsedAddress.replaceAll("'", "''")}'`, "Latitude eq 23.123456", "Longitude eq 83.123456", "Latitude gt 23.1 and Latitude lt 23.2",
      `${inCity} and Latitude ne null and Latitude lt 23.4`, `${inCity} and PostalCode eq '98986-1234'`, `${inCity} and not (Latitude eq null)  and Longitude lt 83.4`,
    ]) {
      expect(await keys(`/Property?$filter=${filter}`, pub), filter).toEqual([]);
      expect(await count(`/Property?$filter=${filter}`, pub), filter).toBe(0);
    }
    // And it is found where a listing with no address or pin is.
    expect((await keys(`/Property?$filter=${inCity} and Latitude eq null`, pub)).sort()).toEqual([withheld.ListingKey, noPin.ListingKey].sort());
    expect((await keys(`/Property?$filter=${inCity} and UnparsedAddress eq null`, pub))).toEqual([withheld.ListingKey]);
    expect(await keys(`/Property?$filter=${inCity} and PostalCode eq '98986'`, pub)).toHaveLength(3);
    // Sorted by the pin or the address, it sits with the listing that has none, wherever its own would have put it.
    for (const by of ["Latitude", "Longitude"]) {
      expect((await keys(`/Property?$filter=${inCity}&$orderby=${by} asc`, pub)).at(-1), by).toBe(pinned.ListingKey);
      expect((await keys(`/Property?$filter=${inCity}&$orderby=${by} desc`, pub))[0], by).toBe(pinned.ListingKey);
    }
    expect((await keys(`/Property?$filter=${inCity}&$orderby=UnparsedAddress asc`, pub))[0]).toBe(withheld.ListingKey);
    // Read a record at a time in that order, every listing still comes once.
    const paged: string[] = [];
    let next: string | undefined = `/Property?$filter=${inCity}&$orderby=Latitude desc&$select=ListingKey,Latitude`;
    while (next) {
      const page = (await (await get(next, pub, 1)).json()) as { value: Row[]; "@odata.nextLink"?: string };
      paged.push(...page.value.map((r) => r.ListingKey));
      next = after(page["@odata.nextLink"]);
    }
    expect(paged.sort()).toEqual([withheld.ListingKey, noPin.ListingKey, pinned.ListingKey].sort());
    // The full feed can be asked.
    expect(await keys("/Property?$filter=Latitude eq 23.123456", full)).toEqual([withheld.ListingKey]);
  });

  it("goes when the seller withholds it and comes back when the seller relents", async () => {
    const listing = await make(`AddressBack${run}`, { Latitude: "24.123456", Longitude: "84.123456" });
    const address = async () => (await (await one(listing, pub)).json()).UnparsedAddress;
    expect(await address()).toBe(listing.UnparsedAddress);
    await edit(listing, { InternetAddressDisplayYN: "no" });
    expect(await address()).toBeNull();
    expect(await keys("/Property?$filter=Latitude eq 24.123456", pub)).toEqual([]);
    await edit(listing, { InternetAddressDisplayYN: "yes" });
    expect(await address()).toBe(listing.UnparsedAddress);
    expect(await keys("/Property?$filter=Latitude eq 24.123456", pub)).toEqual([listing.ListingKey]);
  });
});
