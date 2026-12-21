/*
 * The order of a listing's photos, and which is the main one: who may change it,
 * what is recorded, and that everything showing photos follows it.
 */
import { EVERYTHING } from "../src/lib/access";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { historyTransactional, media, member, property, type Member } from "../src/db/schema";
import { addDocument } from "../src/lib/documents";
import { addPhoto, createListing, getListing, mediaDir, orderPhotos as reorder, removePhoto, searchListings, updateListing } from "../src/lib/listings";
import { MAX_PHOTOS_PER_LISTING } from "../src/lib/rules/local";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const run = Date.now();
// A folder of its own, so that the files in it can be counted.
const folder = mkdtempSync(path.join(tmpdir(), "osmls-photos-"));
process.env.MEDIA_DIR = folder;
let agent: Member, colleague: Member, staff: Member;
let made = 0;

beforeAll(async () => {
  const members = await db.select().from(member);
  const find = (id: string) => members.find((m) => m.MemberMlsId === id)!;
  [agent, staff] = [find("AG1001"), find("ST0001")];
  colleague = members.find((m) => m.OfficeKey === agent.OfficeKey && m.MemberKey !== agent.MemberKey && m.OsmlsRole === "agent" && m.MemberStatus === "Active")!;
});
afterAll(async () => {
  await pool.end();
  rmSync(folder, { recursive: true, force: true });
});

const fields = () => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31", StreetNumber: String(++made),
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
/** Orders them from a page that shows them as they are now. */
const orderPhotos = async (actor: Member, key: string, keys: string[], reason?: string) => reorder(actor, key, keys, [await orderNow(key)], reason);
const rows = (key: string) => db.select().from(media).where(eq(media.ResourceRecordKey, key)).orderBy(asc(media.Order));
const history = async (key: string) =>
  (await db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, key)).orderBy(asc(historyTransactional.OsmlsSequence))).filter((h) => h.FieldName === "Media");

describe("the order of a listing's photos", () => {
  it("is what the agent chose, with the first as the main photo in search results", async () => {
    const { key, keys: [a, b, c], form } = await withPhotos(3);
    const before = await db.select().from(property).where(eq(property.ListingKey, key));
    expect(await orderPhotos(agent, key, [c, a, b])).toEqual({ changed: true });
    expect(await orderNow(key)).toEqual([c, a, b]);
    const found = (await searchListings({ seenAs: EVERYTHING, address: form.StreetName })).rows.find((r) => r.listing.ListingKey === key)!;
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

  it("of two saved together from the same page, one is kept and the other is told, with nothing overwritten unseen", async () => {
    const { key, keys: [a, b, c] } = await withPhotos(3);
    const tries = await Promise.allSettled([reorder(agent, key, [c, b, a], [[a, b, c]]), reorder(agent, key, [b, c, a], [[a, b, c]])]);
    expect(tries.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((tries.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/another order on another page or device/);
    expect(await orderNow(key)).toEqual(tries[0].status === "fulfilled" ? [c, b, a] : [b, c, a]);
    expect((await rows(key)).map((r) => r.Order)).toEqual([1, 2, 3]);
  });

  it("is taken from a page that may have left either of two orders, because a reply was lost", async () => {
    const { key, keys: [a, b, c] } = await withPhotos(3);
    await reorder(agent, key, [c, a, b], [[a, b, c]]);
    // Sent again, it is already so. Put back, it is put back.
    expect(await reorder(agent, key, [c, a, b], [[a, b, c]])).toEqual({ changed: false });
    expect(await reorder(agent, key, [a, b, c], [[a, b, c], [c, a, b]])).toEqual({ changed: true });
    expect(await orderNow(key)).toEqual([a, b, c]);
  });
});

describe("who may order photos", () => {
  it("is the listing agent, or staff with a reason that is recorded", async () => {
    const { key, keys: [a, b] } = await withPhotos(2);
    await expect(orderPhotos(colleague, key, [b, a])).rejects.toThrow(/Only the listing agent, someone with a position over it at its brokerage, or MLS staff/);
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

describe("a photo sent twice because the first answer was lost", () => {
  it("is added once, however the two arrive, and recorded once", async () => {
    const { key } = await withPhotos(0);
    const once = randomUUID();
    const first = await addPhoto(agent, key, png, null, once);
    expect(first.MediaKey).toBe(once);
    const files = readdirSync(mediaDir()).length;
    expect(await addPhoto(agent, key, png, null, once)).toEqual(first);
    expect(existsSync(path.join(mediaDir(), first.OsmlsStoragePath))).toBe(true);
    expect(readdirSync(mediaDir())).toHaveLength(files);
    const together = randomUUID();
    await Promise.all([addPhoto(agent, key, png, null, together), addPhoto(agent, key, png, null, together)]);
    expect(await orderNow(key)).toEqual([once, together]);
    expect(await history(key)).toHaveLength(2);
  });

  it("is still recognised when it was the last one allowed", async () => {
    const { key } = await withPhotos(MAX_PHOTOS_PER_LISTING - 1);
    const last = randomUUID();
    await addPhoto(agent, key, png, null, last);
    expect((await addPhoto(agent, key, png, null, last)).MediaKey).toBe(last);
    await expect(addPhoto(agent, key, png, null, randomUUID())).rejects.toThrow(/at most/);
  });

  it("gives nobody a way to another listing's photo, or past the permission check", async () => {
    const mine = await withPhotos(1);
    const other = await withPhotos(1);
    await expect(addPhoto(agent, other.key, png, null, mine.keys[0])).rejects.toThrow(/could not be added/);
    await expect(addPhoto(colleague, mine.key, png, null, mine.keys[0])).rejects.toThrow(/Only the listing agent/);
    await expect(addPhoto(agent, mine.key, png, null, "not-a-key")).rejects.toThrow(/could not be added/);
    expect(await orderNow(mine.key)).toEqual(mine.keys);
    expect(await orderNow(other.key)).toEqual(other.keys);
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
