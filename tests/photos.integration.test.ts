/*
 * The order of a listing's photos, and which is the main one: who may change it,
 * what is recorded, and that everything showing photos follows it.
 */
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { historyTransactional, media, member, property, type Member } from "../src/db/schema";
import { addDocument } from "../src/lib/documents";
import { addPhoto, createListing, getListing, orderPhotos, removePhoto, searchListings, updateListing } from "../src/lib/listings";
import { MAX_PHOTOS_PER_LISTING } from "../src/lib/rules/local";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const run = Date.now();
let agent: Member, colleague: Member, staff: Member;
let made = 0;

beforeAll(async () => {
  const members = await db.select().from(member);
  const find = (id: string) => members.find((m) => m.MemberMlsId === id)!;
  [agent, staff] = [find("AG1001"), find("ST0001")];
  colleague = members.find((m) => m.OfficeKey === agent.OfficeKey && m.MemberKey !== agent.MemberKey && m.OsmlsRole === "agent" && m.MemberStatus === "Active")!;
});
afterAll(() => pool.end());

const fields = () => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", StreetNumber: String(++made),
  StreetName: `Photo Rd ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98991", BedroomsTotal: "3", BathroomsTotalInteger: "2",
});
async function withPhotos(count: number) {
  const form = fields();
  const listing = await createListing(agent, form);
  const keys: string[] = [];
  for (let i = 0; i < count; i++) keys.push((await addPhoto(agent, listing.ListingKey, png)).MediaKey);
  return { key: listing.ListingKey, keys, form };
}
const orderNow = async (key: string) => (await getListing(key, agent))!.photos.map((p) => p.MediaKey);
const rows = (key: string) => db.select().from(media).where(eq(media.ResourceRecordKey, key)).orderBy(asc(media.Order));
const history = async (key: string) =>
  (await db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, key)).orderBy(asc(historyTransactional.OsmlsSequence))).filter((h) => h.FieldName === "Media");

describe("the order of a listing's photos", () => {
  it("is what the agent chose, with the first as the main photo in search results", async () => {
    const { key, keys: [a, b, c], form } = await withPhotos(3);
    const before = await db.select().from(property).where(eq(property.ListingKey, key));
    expect(await orderPhotos(agent, key, [c, a, b])).toEqual({ changed: true });
    expect(await orderNow(key)).toEqual([c, a, b]);
    const found = (await searchListings({ address: form.StreetName })).rows.find((r) => r.listing.ListingKey === key)!;
    expect(found.firstPhotoKey).toBe(c);
    expect(found.listing.ModificationTimestamp.getTime()).toBeGreaterThan(before[0].ModificationTimestamp.getTime());
    // A photo added afterwards goes last.
    const later = (await addPhoto(agent, key, png)).MediaKey;
    expect(await orderNow(key)).toEqual([c, a, b, later]);
  });

  it("is recorded once, by the numbers the photos had, and marks only the photos that moved as changed", async () => {
    const { key, keys: [a, b, c] } = await withPhotos(3);
    const stamps = new Map((await rows(key)).map((r) => [r.MediaKey, r.ModificationTimestamp.getTime()]));
    await orderPhotos(agent, key, [b, a, c]);
    const entries = (await history(key)).slice(3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ PreviousValue: "Photo order 1, 2, 3", NewValue: "Photo order 2, 1, 3", ChangedByMemberKey: agent.MemberKey, OsmlsStaffCorrection: false });
    expect((await rows(key)).filter((r) => r.ModificationTimestamp.getTime() !== stamps.get(r.MediaKey)).map((r) => r.MediaKey)).toEqual([b, a]);
    // The same order again is no change, and leaves no record.
    expect(await orderPhotos(agent, key, [b, a, c])).toEqual({ changed: false });
    expect(await history(key)).toHaveLength(4);
  });

  it("works after a photo has been removed, and leaves documents alone", async () => {
    const { key, keys: [a, b, c] } = await withPhotos(3);
    const document = await addDocument(agent, key, { bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF\n"), name: "Plan", permission: "Agent Only" });
    await removePhoto(agent, b);
    await orderPhotos(agent, key, [c, a]);
    expect((await history(key)).at(-1)).toMatchObject({ PreviousValue: "Photo order 1, 3", NewValue: "Photo order 3, 1" });
    const now = await rows(key);
    expect(now.filter((r) => r.MediaCategory === "Photo").map((r) => [r.MediaKey, r.Order])).toEqual([[c, 1], [a, 2]]);
    expect(now.find((r) => r.MediaKey === document.MediaKey)).toEqual(document);
  });
});

describe("an order that does not fit the listing's photos", () => {
  it("is refused, and changes and records nothing", async () => {
    const { key, keys: [a, b, c] } = await withPhotos(3);
    const other = await withPhotos(1);
    const recorded = await history(key);
    for (const wrong of [[a, b], [], [a, b, b], [a, b, c, other.keys[0]], [a, b, other.keys[0]], [a, b, "nonsense"]])
      await expect(orderPhotos(agent, key, wrong)).rejects.toThrow(/photos have changed/);
    expect(await orderNow(key)).toEqual([a, b, c]);
    expect(await history(key)).toEqual(recorded);
  });

  it("is refused when a photo was added after the page was opened", async () => {
    const { key, keys: [a, b] } = await withPhotos(2);
    const late = (await addPhoto(agent, key, png)).MediaKey;
    await expect(orderPhotos(agent, key, [b, a])).rejects.toThrow(/photos have changed/);
    expect(await orderNow(key)).toEqual([a, b, late]);
  });

  it("two saved together leave one of the two orders, never a mixture", async () => {
    const { key, keys: [a, b, c] } = await withPhotos(3);
    await Promise.all([orderPhotos(agent, key, [c, b, a]), orderPhotos(agent, key, [b, c, a])]);
    expect([[c, b, a], [b, c, a]]).toContainEqual(await orderNow(key));
    expect((await rows(key)).map((r) => r.Order)).toEqual([1, 2, 3]);
  });
});

describe("who may order photos", () => {
  it("is the listing agent, or staff with a reason that is recorded", async () => {
    const { key, keys: [a, b] } = await withPhotos(2);
    await expect(orderPhotos(colleague, key, [b, a])).rejects.toThrow(/Only the listing agent or MLS staff/);
    await expect(orderPhotos(staff, key, [b, a])).rejects.toThrow(/needs a reason/);
    expect(await orderNow(key)).toEqual([a, b]);
    await orderPhotos(staff, key, [b, a], "The main photo showed the house next door.");
    expect((await history(key)).at(-1)).toMatchObject({ ChangedByMemberKey: staff.MemberKey, OsmlsStaffCorrection: true, OsmlsCorrectionReason: "The main photo showed the house next door." });
  });

  it("is not the agent once the listing has ended", async () => {
    const { key, keys: [a, b], form } = await withPhotos(2);
    await updateListing(agent, key, { ...form, StandardStatus: "Canceled" });
    await expect(orderPhotos(agent, key, [b, a])).rejects.toThrow(/can only be changed by MLS staff/);
  });
});

describe("the most photos a listing can have", () => {
  it("holds when the last are added together", async () => {
    const { key } = await withPhotos(MAX_PHOTOS_PER_LISTING - 1);
    const added = await Promise.allSettled([addPhoto(agent, key, png), addPhoto(agent, key, png)]);
    expect(added.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await orderNow(key)).toHaveLength(MAX_PHOTOS_PER_LISTING);
  });
});
