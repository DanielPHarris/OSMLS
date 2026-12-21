/*
 * Publishing a draft: exactly what was reviewed becomes one listing, with its
 * photos, or nothing does.
 */
import { EVERYTHING } from "../src/lib/access";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { draftPhoto, fieldDefinition, historyTransactional, listingDraft, media, member, office, property, type Member } from "../src/db/schema";
import { addDraftPhoto, deleteDraft, getDraft, listDrafts, orderDraftPhotos, publishDraft, publishedAs, removeDraftPhoto, reviewDraft, saveDraft } from "../src/lib/drafts";
import { createListing, getListing, mediaDir, mlsDate, searchListings } from "../src/lib/listings";
import { getMarketTime } from "../src/lib/market-time";
import { overlapping } from "./overlap";

const folder = mkdtempSync(path.join(tmpdir(), "osmls-publish-"));
process.env.MEDIA_DIR = folder;
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const run = Date.now();
let made = 0;
let agent: Member, colleague: Member, staff: Member;

beforeAll(async () => {
  const members = await db.select().from(member);
  agent = members.find((m) => m.MemberMlsId === "AG1001")!;
  staff = members.find((m) => m.MemberMlsId === "ST0001")!;
  colleague = members.find((m) => m.OfficeKey === agent.OfficeKey && m.MemberKey !== agent.MemberKey && m.OsmlsRole === "agent" && m.MemberStatus === "Active")!;
});
afterAll(async () => {
  await pool.end();
  rmSync(folder, { recursive: true, force: true });
});

const complete = (): Record<string, string> => ({
  PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31", StreetNumber: String(++made), StreetName: `Publish Rd ${run}`, City: "Testville",
  StateOrProvince: "wa", PostalCode: "98992", BedroomsTotal: "3", BathroomsTotalInteger: "2", GarageSpaces: "2.5", PublicRemarks: "As reviewed.",
  ShowingRequirements: "Appointment Only|Call Listing Agent", Latitude: "47.5", Longitude: "-122.5",
});
const changes = (answers: Record<string, string>) => Object.fromEntries(Object.entries(answers).map(([k, now]) => [k, { was: [""], now }]));
async function drafted(answers = complete(), photos = 0) {
  const key = randomUUID();
  await saveDraft(agent, key, changes(answers), false);
  const keys: string[] = [];
  for (let i = 0; i < photos; i++) keys.push((await addDraftPhoto(agent, key, png, randomUUID(), true)).PhotoKey);
  return { key, answers, photos: keys, seal: (await reviewDraft(agent, key))!.seal };
}
const listingsAt = (answers: Record<string, string>) => db.select().from(property).where(sql`${property.StreetName} = ${answers.StreetName} and ${property.StreetNumber} = ${answers.StreetNumber}`);

describe("publishing what was reviewed", () => {
  it("makes the listing the same answers would have made, and what the review showed", async () => {
    const { key, answers } = await drafted();
    const review = (await reviewDraft(agent, key))!;
    expect(review.problems).toEqual([]);
    const { listingKey } = await publishDraft(agent, key, review.seal, "Active");
    const made = (await getListing(listingKey, agent))!.listing;
    // The date the agreement ends is the one answer not kept on the listing itself: it is confidential, and kept apart.
    const { ExpirationDate: expires, ...onTheListing } = review.asListing;
    for (const [name, value] of Object.entries(onTheListing)) expect([name, made[name as keyof typeof made]]).toEqual([name, value]);
    expect((await getListing(listingKey, agent))!.expirationDate).toBe(expires);
    expect(made).toMatchObject({ StandardStatus: "Active", StateOrProvince: "WA", OsmlsLocalFields: { GarageSpaces: 2.5 }, ListAgentKey: agent.MemberKey, ListOfficeKey: agent.OfficeKey, OriginalListPrice: 500000, OnMarketDate: await mlsDate(new Date()) });

    const direct = await createListing(agent, { ...answers, StandardStatus: "Active", StreetNumber: "d" + answers.StreetNumber });
    const own = new Set(["ListingKey", "ListingId", "StreetNumber", "UnparsedAddress", "OriginalEntryTimestamp", "ModificationTimestamp", "StatusChangeTimestamp"]);
    const rest = (l: object) => Object.fromEntries(Object.entries(l).filter(([k]) => !own.has(k)));
    expect(rest(made)).toEqual(rest(direct));
  });

  it("takes the photos along, in their order and with their files, and leaves no draft behind", async () => {
    const { key, photos: [a, b, c] } = await drafted(complete(), 3);
    const pathOf = Object.fromEntries((await getDraft(agent, key))!.photos.map((p) => [p.PhotoKey, p.OsmlsStoragePath]));
    await orderDraftPhotos(agent, key, [c, a, b], [[a, b, c]]);
    const { seal } = (await reviewDraft(agent, key))!;
    const { listingKey } = await publishDraft(agent, key, seal, "Coming Soon");
    const { photos, listing } = (await getListing(listingKey, colleague))!;
    expect(photos.map((p) => [p.Order, p.OsmlsStoragePath])).toEqual([[1, pathOf[c]], [2, pathOf[a]], [3, pathOf[b]]]);
    for (const p of photos) expect(existsSync(path.join(mediaDir(), p.OsmlsStoragePath))).toBe(true);
    expect((await searchListings({ seenAs: EVERYTHING, listingId: listing.ListingId })).rows[0].firstPhotoKey).toBe(photos[0].MediaKey);

    expect(await getDraft(agent, key)).toBeNull();
    expect((await listDrafts(agent)).some((d) => d.draft.DraftKey === key)).toBe(false);
    expect(await publishedAs(agent, key)).toBe(listingKey);
    expect(await publishedAs(colleague, key)).toBeNull();
    expect(await db.select().from(draftPhoto).where(eq(draftPhoto.DraftKey, key))).toEqual([]);
    expect((await db.select().from(listingDraft).where(eq(listingDraft.DraftKey, key)))[0].Answers).toEqual({});

    const history = await db.select().from(historyTransactional).where(eq(historyTransactional.ResourceRecordKey, listingKey)).orderBy(asc(historyTransactional.OsmlsSequence));
    expect(history.map((h) => [h.FieldName, h.PreviousValue, h.NewValue, h.ChangeType, h.ChangedByMemberKey])).toEqual([
      ["StandardStatus", null, "Coming Soon", "New Listing", agent.MemberKey],
      ["ExpirationDate", null, "2999-12-31", null, agent.MemberKey],
      ["Media", null, "3 photos added", null, agent.MemberKey],
    ]);
  });

  it("counts no time spent as a draft, and follows the MLS's rules from then on", async () => {
    for (const [status, onMarket] of [["Active", true], ["Coming Soon", false]] as const) {
      const { key, seal } = await drafted();
      await db.update(listingDraft).set({ OriginalEntryTimestamp: new Date(Date.now() - 200 * 86_400_000) }).where(eq(listingDraft.DraftKey, key));
      const { listingKey } = await publishDraft(agent, key, seal, status);
      const time = (await getMarketTime([listingKey])).get(listingKey)!;
      expect([status, time.daysOnMarket, time.cumulativeDaysOnMarket, time.firstOnMarketDate !== null]).toEqual([status, 0, 0, onMarket]);
      const { listing } = (await getListing(listingKey, agent))!;
      expect(Date.now() - listing.OriginalEntryTimestamp.getTime()).toBeLessThan(60_000);
    }
  });

  it("leaves out, having said so, what the property type is not asked", async () => {
    const land: Record<string, string> = { ...complete(), PropertyType: "Land" };
    delete land.BathroomsTotalInteger;
    const { key } = await drafted(land);
    const review = (await reviewDraft(agent, key))!;
    expect(review.setAside).toEqual(["Bedrooms", "Garage spaces"]);
    const { listingKey } = await publishDraft(agent, key, review.seal, "Active");
    expect((await getListing(listingKey, agent))!.listing).toMatchObject({ BedroomsTotal: null, BathroomsTotalInteger: null, OsmlsLocalFields: {} });
  });
});

describe("one draft, one listing", () => {
  it("however many times it is asked for, and however close together", async () => {
    const { key, seal, answers } = await drafted(complete(), 1);
    const all = await Promise.all([1, 2, 3, 4].map(() => publishDraft(agent, key, seal, "Active")));
    expect(new Set(all.map((r) => r.listingKey)).size).toBe(1);
    expect(await publishDraft(agent, key, seal, "Active")).toEqual(all[0]);
    // Asked again otherwise, it is still the listing it is.
    expect(await publishDraft(agent, key, "another", "Coming Soon")).toEqual(all[0]);
    const listings = await listingsAt(answers);
    expect(listings).toHaveLength(1);
    expect(listings[0].StandardStatus).toBe("Active");
    expect(await db.select().from(media).where(eq(media.ResourceRecordKey, all[0].listingKey))).toHaveLength(1);
  });

  it("and nothing sent late from another device changes or deletes it", async () => {
    const { key, seal, photos } = await drafted(complete(), 1);
    const { listingKey } = await publishDraft(agent, key, seal, "Active");
    const before = await getListing(listingKey, agent);
    for (const late of [
      () => saveDraft(agent, key, { City: { was: ["Testville"], now: "Elsewhere" } }, true),
      () => saveDraft(agent, key, changes({ City: "Elsewhere" }), false),
      () => addDraftPhoto(agent, key, png, randomUUID(), true),
      () => orderDraftPhotos(agent, key, photos, [photos]),
      () => removeDraftPhoto(agent, key, photos[0]),
      () => deleteDraft(agent, key),
    ])
      await expect(late()).rejects.toThrow(/has been published/);
    expect(await getListing(listingKey, agent)).toEqual(before);
  });
});

describe("anything but what was reviewed", () => {
  const refused = async (key: string, seal: string, why: RegExp, answers: Record<string, string>, status = "Active") => {
    await expect(publishDraft(agent, key, seal, status)).rejects.toThrow(why);
    expect(await listingsAt(answers)).toEqual([]);
    expect(await getDraft(agent, key)).not.toBeNull();
  };
  const CHANGED = /Not published yet/;

  it("is not published: an answer, a photo or the order of them changed since", async () => {
    const what: ((d: Awaited<ReturnType<typeof drafted>>) => Promise<unknown>)[] = [
      (d) => saveDraft(agent, d.key, { ListPrice: { was: ["500000"], now: "50000" } }, true),
      (d) => addDraftPhoto(agent, d.key, png, randomUUID(), true),
      (d) => removeDraftPhoto(agent, d.key, d.photos[0]),
      (d) => orderDraftPhotos(agent, d.key, [...d.photos].reverse(), [d.photos]),
    ];
    for (const change of what) {
      const d = await drafted(complete(), 2);
      await change(d);
      await refused(d.key, d.seal, CHANGED, d.answers);
      // Looked over again, it can be.
      await publishDraft(agent, d.key, (await reviewDraft(agent, d.key))!.seal, "Active");
    }
  });

  it("is not published: changed and then put back is still looked over again", async () => {
    const d = await drafted();
    await saveDraft(agent, d.key, { City: { was: ["Testville"], now: "Elsewhere" } }, true);
    await saveDraft(agent, d.key, { City: { was: ["Elsewhere"], now: "Testville" } }, true);
    await refused(d.key, d.seal, CHANGED, d.answers);
  });

  it("is not published: the MLS's fields, or the agent's office, changed since", async () => {
    const d = await drafted();
    await db.update(fieldDefinition).set({ Retired: true }).where(eq(fieldDefinition.FieldName, "GarageSpaces"));
    try {
      await refused(d.key, d.seal, CHANGED, d.answers);
      expect((await reviewDraft(agent, d.key))!.retired).toEqual(["Garage spaces"]);
    } finally {
      await db.update(fieldDefinition).set({ Retired: false }).where(eq(fieldDefinition.FieldName, "GarageSpaces"));
    }
    const [elsewhere] = await db.select().from(office).where(sql`${office.OfficeKey} <> ${agent.OfficeKey}`).limit(1);
    await db.update(member).set({ OfficeKey: elsewhere.OfficeKey }).where(eq(member.MemberKey, agent.MemberKey));
    try {
      await refused(d.key, d.seal, CHANGED, d.answers);
    } finally {
      await db.update(member).set({ OfficeKey: agent.OfficeKey }).where(eq(member.MemberKey, agent.MemberKey));
    }
  });

  it("is not published: the same answers, under words that have changed since", async () => {
    const d = await drafted();
    const [was] = await db.select().from(fieldDefinition).where(eq(fieldDefinition.FieldName, "GarageSpaces"));
    const [listOffice] = await db.select().from(office).where(eq(office.OfficeKey, agent.OfficeKey!));
    const ways: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
      ["what a field is called", () => db.update(fieldDefinition).set({ DisplayName: "Covered parking spaces" }).where(eq(fieldDefinition.FieldName, "GarageSpaces")), () => db.update(fieldDefinition).set({ DisplayName: was.DisplayName }).where(eq(fieldDefinition.FieldName, "GarageSpaces"))],
      ["a question nobody answered", () => db.update(fieldDefinition).set({ DisplayName: "Floors" }).where(eq(fieldDefinition.FieldName, "Stories")), () => db.update(fieldDefinition).set({ DisplayName: "Number of stories" }).where(eq(fieldDefinition.FieldName, "Stories"))],
      ["the office's name", () => db.update(office).set({ OfficeName: "Renamed Realty" }).where(eq(office.OfficeKey, listOffice.OfficeKey)), () => db.update(office).set({ OfficeName: listOffice.OfficeName }).where(eq(office.OfficeKey, listOffice.OfficeKey))],
      ["the office's number", () => db.update(office).set({ OfficeMlsId: `NEW${run}` }).where(eq(office.OfficeKey, listOffice.OfficeKey)), () => db.update(office).set({ OfficeMlsId: listOffice.OfficeMlsId }).where(eq(office.OfficeKey, listOffice.OfficeKey))],
      ["the agent's name", () => db.update(member).set({ MemberFullName: "Alex Renamed" }).where(eq(member.MemberKey, agent.MemberKey)), () => db.update(member).set({ MemberFullName: agent.MemberFullName }).where(eq(member.MemberKey, agent.MemberKey))],
      ["the agent's phone", () => db.update(member).set({ MemberDirectPhone: "555-0000" }).where(eq(member.MemberKey, agent.MemberKey)), () => db.update(member).set({ MemberDirectPhone: agent.MemberDirectPhone }).where(eq(member.MemberKey, agent.MemberKey))],
    ];
    const missed: string[] = [];
    for (const [what, change, undo] of ways) {
      // Each on a draft of its own, so that one that gets through does not hide the next.
      const each = what === ways[0][0] ? d : await drafted();
      await change();
      try {
        await publishDraft(agent, each.key, each.seal, "Active").then(() => missed.push(what), (e: Error) => expect(e.message).toMatch(CHANGED));
      } finally {
        await undo();
      }
    }
    expect(missed).toEqual([]);
  });

  it("is held back by nothing the review does not show", async () => {
    const d = await drafted();
    await db.update(fieldDefinition).set({ Maximum: 98, Searchable: true, ModificationTimestamp: new Date() }).where(eq(fieldDefinition.FieldName, "GarageSpaces"));
    await db.update(office).set({ ModificationTimestamp: new Date() }).where(eq(office.OfficeKey, agent.OfficeKey!));
    try {
      await publishDraft(agent, d.key, d.seal, "Active");
    } finally {
      await db.update(fieldDefinition).set({ Maximum: 99 }).where(eq(fieldDefinition.FieldName, "GarageSpaces"));
    }
  });

  it("is not published: unfinished, or with no status a new listing can have", async () => {
    const { ListPrice, ...rest } = complete();
    expect(ListPrice).toBe("500000");
    const unfinished = await drafted(rest);
    await refused(unfinished.key, unfinished.seal, /left to finish/, rest);
    const wrong = await drafted({ ...complete(), GarageSpaces: "two" });
    await refused(wrong.key, wrong.seal, /left to finish/, wrong.answers);
    const whole = await drafted();
    for (const status of ["", "Closed", "Pending", "toString"]) await refused(whole.key, whole.seal, /Choose/, whole.answers, status);
  });

  it("is not published by anyone else, or by an agent suspended as they publish", async () => {
    const d = await drafted();
    for (const other of [colleague, staff]) {
      await expect(publishDraft(other, d.key, d.seal, "Active")).rejects.toThrow(/not here|Only agents/);
      expect(await reviewDraft(other, d.key)).toBeNull();
    }
    const result = await overlapping(
      `select 1 from "Member" where "MemberKey" = '${agent.MemberKey}' for update`,
      `update "Member" set "MemberStatus" = 'Inactive' where "MemberKey" = '${agent.MemberKey}'`,
      () => publishDraft(agent, d.key, d.seal, "Active"),
    );
    await db.update(member).set({ MemberStatus: "Active" }).where(eq(member.MemberKey, agent.MemberKey));
    expect(result.status).toBe("rejected");
    expect(await listingsAt(d.answers)).toEqual([]);
    // Nothing was lost by it.
    expect((await getDraft(agent, d.key))!.answers).toMatchObject({ City: "Testville" });
  });

  it("is not published by a save that lands while it is being published", async () => {
    const d = await drafted();
    const result = await overlapping(
      `select 1 from "OsmlsListingDraft" where "DraftKey" = '${d.key}' for update`,
      `update "OsmlsListingDraft" set "Answers" = "Answers" || '{"ListPrice":"1"}', "Revision" = "Revision" + 1 where "DraftKey" = '${d.key}'`,
      () => publishDraft(agent, d.key, d.seal, "Active"),
    );
    expect(String((result as PromiseRejectedResult).reason)).toMatch(CHANGED);
    expect(await listingsAt(d.answers)).toEqual([]);
  });
});
