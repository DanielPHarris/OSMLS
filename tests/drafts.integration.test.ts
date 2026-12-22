/*
 * Private drafts against the test database: what is typed is kept, right or
 * wrong; two pages cannot overwrite each other unseen; and no one but the agent
 * who started a draft can find it, anywhere.
 */
import { EVERYTHING } from "../src/lib/access";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { draftPhoto, listingDraft, member, type Member } from "../src/db/schema";
import { createDataConsumer } from "../src/lib/data-exchange";
import { addDraftPhoto, deleteDraft, draftAddress, draftState, getDraft, getDraftPhoto, listDrafts, orderDraftPhotos, removeDraftPhoto, saveDraft, type Change } from "../src/lib/drafts";
import { listFieldDefinitions } from "../src/lib/field-definitions";
import type { FieldDefinition } from "../src/lib/listing-fields";
import { addPhoto, createListing, getPhoto, mediaDir, mlsDate, searchListings, searchPins } from "../src/lib/listings";
import { MAX_PHOTOS_PER_LISTING } from "../src/lib/rules/local";
import { GET as feed } from "../src/app/api/reso/[[...path]]/route";
import { overlapping } from "./overlap";

const folder = mkdtempSync(path.join(tmpdir(), "osmls-drafts-"));
process.env.MEDIA_DIR = folder;
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const run = Date.now();
let agent: Member, colleague: Member, staff: Member, suspended: Member;
let fields: FieldDefinition[];

beforeAll(async () => {
  const members = await db.select().from(member);
  agent = members.find((m) => m.MemberMlsId === "AG1001")!;
  staff = members.find((m) => m.MemberMlsId === "ST0001")!;
  colleague = members.find((m) => m.OfficeKey === agent.OfficeKey && m.MemberKey !== agent.MemberKey && m.OsmlsRole === "agent" && m.MemberStatus === "Active")!;
  suspended = { ...agent, MemberStatus: "Inactive" };
  fields = await listFieldDefinitions();
});
afterAll(async () => {
  await pool.end();
  rmSync(folder, { recursive: true, force: true });
});

const fromBlank = (answers: Record<string, string>): Record<string, Change> => Object.fromEntries(Object.entries(answers).map(([k, now]) => [k, { was: [""], now }]));
async function started(answers: Record<string, string> = { StreetName: `Draft Rd ${run}` }) {
  const key = randomUUID();
  await saveDraft(agent, key, fromBlank(answers), false);
  return key;
}
const answersIn = async (key: string) => (await getDraft(agent, key))?.answers;
const rowOf = async (key: string) => (await db.select().from(listingDraft).where(eq(listingDraft.DraftKey, key)))[0];
const COMPLETE = {
  PropertyType: "Residential", ListPrice: "500000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31", StreetNumber: "1", StreetName: "Whole Rd", City: "Testville",
  StateOrProvince: "wa", PostalCode: "98991", BedroomsTotal: "3", BathroomsTotalInteger: "2",
};
const problemsOf = (answers: Record<string, string>) => Object.fromEntries(draftState(fields, answers).problems.map((p) => [p.name, p.message]));

describe("saving", () => {
  it("starts with one fact, and keeps what is typed even when it is wrong", async () => {
    const key = await started({ ParcelNumber: "123-45" });
    expect(await answersIn(key)).toEqual({ ParcelNumber: "123-45" });
    await saveDraft(agent, key, fromBlank({ ListPrice: "6l5,000", YearBuilt: "19", GarageSpaces: "two", StateOrProvince: "Nevada" }), true);
    expect(await answersIn(key)).toEqual({ ParcelNumber: "123-45", ListPrice: "6l5,000", YearBuilt: "19", GarageSpaces: "two", StateOrProvince: "Nevada" });
  });

  it("stores nothing for a blank, and takes an answer away when it is cleared", async () => {
    const key = await started({ City: "Testville", UnitNumber: "   " });
    expect(await answersIn(key)).toEqual({ City: "Testville" });
    await saveDraft(agent, key, { City: { was: ["Testville"], now: "" } }, true);
    expect(await answersIn(key)).toEqual({});
  });

  it("sent again because the reply was lost, changes nothing more and starts nothing twice", async () => {
    const key = randomUUID();
    await saveDraft(agent, key, fromBlank({ City: "Testville" }), false);
    const before = await rowOf(key);
    expect((await saveDraft(agent, key, fromBlank({ City: "Testville" }), false)).conflicts).toEqual([]);
    expect(await rowOf(key)).toEqual(before);
    // More was typed before it was sent again: what the first one left is this page's own.
    expect((await saveDraft(agent, key, { City: { was: ["", "Testville"], now: "Testville Heights" } }, false)).conflicts).toEqual([]);
    expect(await answersIn(key)).toEqual({ City: "Testville Heights" });
  });

  it("refuses a question that does not exist and an answer without end, and saves none of it", async () => {
    const key = await started();
    const before = await rowOf(key);
    for (const bad of [{ Nonsense: "1" }, { StandardStatus: "Active" }, { ClosePrice: "1" }, { ListAgentKey: colleague.MemberKey }, { PublicRemarks: "x".repeat(20_001) }] as Record<string, string>[])
      await expect(saveDraft(agent, key, fromBlank({ City: "Elsewhere", ...bad }), true)).rejects.toThrow();
    expect(await rowOf(key)).toEqual(before);
  });

  it("records when it was started and last changed", async () => {
    const key = await started();
    const before = await rowOf(key);
    await saveDraft(agent, key, fromBlank({ City: "Testville" }), true);
    const after = await rowOf(key);
    expect(after.OriginalEntryTimestamp).toEqual(before.OriginalEntryTimestamp);
    expect(after.ModificationTimestamp.getTime()).toBeGreaterThan(before.ModificationTimestamp.getTime());
    expect(after.Revision).toBe(before.Revision + 1);
  });
});

describe("the same draft open in two places", () => {
  it("keeps both changes when they are to different answers", async () => {
    const key = await started({ City: "Testville" });
    await Promise.all([saveDraft(agent, key, fromBlank({ ListPrice: "500000" }), true), saveDraft(agent, key, fromBlank({ YearBuilt: "1999" }), true)]);
    expect(await answersIn(key)).toEqual({ City: "Testville", ListPrice: "500000", YearBuilt: "1999" });
  });

  it("overwrites neither when they are to the same answer: the second is told, and its other answers are saved", async () => {
    const key = await started({ ListPrice: "500000" });
    await saveDraft(agent, key, { ListPrice: { was: ["500000"], now: "510000" } }, true);
    const second = await saveDraft(agent, key, { ListPrice: { was: ["500000"], now: "490000" }, City: { was: [""], now: "Testville" } }, true);
    expect(second.conflicts).toEqual(["ListPrice"]);
    expect(second.answers).toEqual({ ListPrice: "510000", City: "Testville" });
    expect(await answersIn(key)).toEqual({ ListPrice: "510000", City: "Testville" });
    // Having seen the other, it can be replaced on purpose.
    expect((await saveDraft(agent, key, { ListPrice: { was: ["510000"], now: "490000" } }, true)).conflicts).toEqual([]);
    expect((await answersIn(key))!.ListPrice).toBe("490000");
  });

  it("does not bring back an answer cleared in the other place", async () => {
    const key = await started({ UnitNumber: "4" });
    await saveDraft(agent, key, { UnitNumber: { was: ["4"], now: "" } }, true);
    expect((await saveDraft(agent, key, { UnitNumber: { was: ["4"], now: "5" } }, true)).conflicts).toEqual(["UnitNumber"]);
    expect(await answersIn(key)).toEqual({});
  });

  it("does not bring back a deleted draft by a save that was on its way", async () => {
    const key = await started();
    await deleteDraft(agent, key);
    await expect(saveDraft(agent, key, fromBlank({ City: "Testville" }), true)).rejects.toThrow(/may have been deleted/);
    await expect(addDraftPhoto(agent, key, png, randomUUID(), true)).rejects.toThrow(/may have been deleted/);
    expect(await getDraft(agent, key)).toBeNull();
  });
});

describe("what is left to finish", () => {
  it("is nothing for what would be accepted as a new listing", () => {
    expect(problemsOf(COMPLETE)).toEqual({});
    expect(problemsOf({ ...COMPLETE, GarageSpaces: "2.5", AssociationYN: "yes", AssociationFee: "95", AssociationFeeFrequency: "Monthly" })).toEqual({});
  });

  it("names what is missing without calling it wrong, and says what is wrong with the rest, all at once", () => {
    const { ListPrice, BedroomsTotal, ...rest } = COMPLETE;
    expect([ListPrice, BedroomsTotal]).toEqual(["500000", "3"]);
    expect(problemsOf({ ...rest, PostalCode: "9", GarageSpaces: "two", AssociationFee: "95", Latitude: "47" })).toEqual({
      ListPrice: null, BedroomsTotal: null, PostalCode: "Use a five-digit ZIP code, or ZIP+4.", GarageSpaces: "Garage spaces must be a number in steps of 0.5.",
      Longitude: "A location needs both latitude and longitude. Fill in both, or clear both.",
    });
    expect(problemsOf({ ...COMPLETE, AssociationFee: "95" })).toEqual({ AssociationFeeFrequency: "Say how often this fee is paid." });
    // A price typed badly is a price to correct, not a missing one, and never becomes another price.
    expect(problemsOf({ ...COMPLETE, ListPrice: "6l5,000" })).toEqual({ ListPrice: "List price must be a number." });
  });

  it("asks nothing that depends on a property type until there is one, and assumes none", () => {
    const missing = Object.keys(problemsOf({}));
    expect(missing.sort()).toEqual(["City", "ExpirationDate", "ListPrice", "ListingContractDate", "PostalCode", "PropertyType", "StateOrProvince", "StreetName", "StreetNumber"]);
    const { BedroomsTotal, BathroomsTotalInteger, ...land } = { ...COMPLETE, PropertyType: "Land" };
    expect([BedroomsTotal, BathroomsTotalInteger]).toEqual(["3", "2"]);
    expect(problemsOf(land)).toEqual({});
  });

  it("sets aside, and keeps, what the property type is not asked", () => {
    const state = draftState(fields, { ...COMPLETE, PropertyType: "Land", GarageSpaces: "2", LivingArea: "900" });
    expect(state.problems).toEqual([]);
    expect(state.setAside).toEqual(["Bedrooms", "Bathrooms", "Garage spaces"]);
    expect(state.answers).toMatchObject({ BedroomsTotal: "3", GarageSpaces: "2" });
  });

  it("follows the fields as they are now: one retired since is said, and not held against the draft", () => {
    const now = fields.map((f) => (f.name === "GarageSpaces" ? { ...f, retired: true } : f));
    const state = draftState(now, { ...COMPLETE, GarageSpaces: "two" });
    expect(state.problems).toEqual([]);
    expect(state.retired).toEqual(["Garage spaces"]);
  });

  it("agrees with what a new listing is refused for", async () => {
    for (const change of [{}, { PostalCode: "1" }, { StreetName: "" }, { BedroomsTotal: "" }, { BathroomsTotalInteger: "x" }, { GarageSpaces: "2.3" }, { ListingContractDate: "2999-01-01" }, { YearBuilt: "12" }, { BathroomsFull: "9" }, { Latitude: "47" }, { StateOrProvince: "Wash" }, { ListPrice: "0" }] as Record<string, string>[]) {
      const answers = { ...COMPLETE, StreetNumber: randomUUID().slice(0, 8), ...change };
      const refused = await createListing(agent, { ...answers, StandardStatus: "Active" }).then(() => false, () => true);
      expect([change, draftState(fields, answers, await mlsDate(new Date())).problems.length > 0]).toEqual([change, refused]);
    }
  });

  it("says where the property is as far as it is known", () => {
    expect(draftAddress({})).toBeNull();
    expect(draftAddress({ StreetName: "Ridge Rd" })).toBe("Ridge Rd");
    expect(draftAddress({ StreetNumber: "1", StreetName: "Ridge Rd", UnitNumber: "2", StateOrProvince: "nv" })).toBe("1 Ridge Rd #2, NV");
  });
});

describe("whose a draft is", () => {
  it("is the agent's who started it: to a colleague, to staff and to a suspended member it does not exist", async () => {
    const key = await started();
    const photo = await addDraftPhoto(agent, key, png, randomUUID(), true);
    const before = await getDraft(agent, key);
    for (const other of [colleague, staff, suspended]) {
      expect(await getDraft(other, key)).toBeNull();
      expect(await getDraftPhoto(other, photo.PhotoKey)).toBeNull();
      expect((await listDrafts(other)).filter((d) => d.draft.DraftKey === key)).toEqual([]);
    }
    const never = randomUUID();
    for (const other of [colleague, staff]) {
      const tries = (k: string, p: string) => [
        () => saveDraft(other, k, fromBlank({ City: "Taken" }), true),
        () => deleteDraft(other, k),
        () => addDraftPhoto(other, k, png, randomUUID(), true),
        () => orderDraftPhotos(other, k, [p], [[p]]),
        () => removeDraftPhoto(other, k, p),
      ];
      // Refused in the words used for a draft that never was.
      const said = async (work: () => Promise<unknown>) => work().then(() => "allowed", (e: Error) => e.message);
      const [theirs, none] = [tries(key, photo.PhotoKey), tries(never, photo.PhotoKey)];
      for (const [i, work] of theirs.entries()) {
        expect(await said(work)).not.toBe("allowed");
        expect(await said(work)).toBe(await said(none[i]));
      }
    }
    // Nor can a key be taken over by claiming to start it.
    await expect(saveDraft(colleague, key, fromBlank({ City: "Taken" }), false)).rejects.toThrow(/not here/);
    expect(await getDraft(agent, key)).toEqual(before);
  });

  it("is not staff's to start", async () => {
    await expect(saveDraft(staff, randomUUID(), fromBlank({ City: "x" }), false)).rejects.toThrow(/Only agents/);
  });

  it("saves nothing for an agent suspended while the save was under way", async () => {
    const key = await started({ City: "Testville" });
    const result = await overlapping(
      `select 1 from "Member" where "MemberKey" = '${agent.MemberKey}' for update`,
      `update "Member" set "MemberStatus" = 'Inactive' where "MemberKey" = '${agent.MemberKey}'`,
      () => saveDraft(agent, key, { City: { was: ["Testville"], now: "Elsewhere" } }, true),
    );
    await db.update(member).set({ MemberStatus: "Active" }).where(eq(member.MemberKey, agent.MemberKey));
    expect(result.status).toBe("rejected");
    expect(await answersIn(key)).toEqual({ City: "Testville" });
  });

  it("appears nowhere a listing does", async () => {
    const street = `Nowhere Rd ${run}`;
    const key = await started({ ...COMPLETE, StreetName: street, Latitude: "47.5", Longitude: "-122.5" });
    const photo = await addDraftPhoto(agent, key, png, randomUUID(), true);
    expect((await searchListings({ seenAs: EVERYTHING, text: street })).total).toBe(0);
    expect(await searchPins({ seenAs: EVERYTHING, text: street })).toEqual([]);
    expect(await getPhoto(photo.PhotoKey)).toBeNull();
    const admin = (await db.select().from(member).where(eq(member.MemberMlsId, "ST0001")))[0];
    const { token } = await createDataConsumer(admin, { feed: "full", name: `Drafts ${run}` });
    const read = async (what: string) => {
      const url = `http://localhost:3000/api/reso/${what}`;
      const response = await feed(new Request(url, { headers: { authorization: `Bearer ${token}` } }) as never, { params: Promise.resolve({ path: [what.split("?")[0]] }) } as never);
      return (await response.json()).value;
    };
    expect(await read(`Property?$filter=StreetName eq '${street}'`)).toEqual([]);
    expect(await read(`Media?$filter=MediaKey eq '${photo.PhotoKey}'`)).toEqual([]);
    // It has no history and has used up no listing number.
    expect((await db.execute(sql`select count(*)::int as n from "HistoryTransactional" where "ResourceRecordKey" = ${key}`)).rows).toEqual([{ n: 0 }]);
  });
});

describe("a draft's photos", () => {
  it("can be what starts it, and are added once however often they are sent", async () => {
    const key = randomUUID();
    const photoKey = randomUUID();
    const first = await addDraftPhoto(agent, key, png, photoKey, false);
    expect(await addDraftPhoto(agent, key, png, photoKey, false)).toEqual(first);
    expect((await getDraft(agent, key))!.photos).toEqual([first]);
    expect(await answersIn(key)).toEqual({});
    const listed = (await listDrafts(agent)).find((d) => d.draft.DraftKey === key)!;
    expect(listed).toMatchObject({ firstPhotoKey: photoKey, photoCount: 1 });
  });

  it("are put in order and removed, and an order that no longer fits is refused", async () => {
    const key = await started();
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    for (const k of [a, b, c]) await addDraftPhoto(agent, key, png, k, true);
    const order = async () => (await getDraft(agent, key))!.photos.map((p) => p.PhotoKey);
    await orderDraftPhotos(agent, key, [c, a, b], [[a, b, c]]);
    // Arranged from a page that does not know of that order.
    await expect(orderDraftPhotos(agent, key, [b, a, c], [[a, b, c]])).rejects.toThrow(/another order on another page or device/);
    expect(await order()).toEqual([c, a, b]);
    await removeDraftPhoto(agent, key, a);
    await removeDraftPhoto(agent, key, a);
    expect(await order()).toEqual([c, b]);
    for (const wrong of [[c, a, b], [c], [c, c], [c, randomUUID()]]) await expect(orderDraftPhotos(agent, key, wrong, [[c, b]])).rejects.toThrow(/have changed/);
    expect(await order()).toEqual([c, b]);
  });

  it("cannot be another draft's or a listing's, and stop at the most a listing can have", async () => {
    const [one, two] = [await started(), await started()];
    const photo = await addDraftPhoto(agent, one, png, randomUUID(), true);
    await expect(addDraftPhoto(agent, two, png, photo.PhotoKey, true)).rejects.toThrow(/could not be added/);
    await removeDraftPhoto(agent, two, photo.PhotoKey);
    expect((await getDraft(agent, one))!.photos).toHaveLength(1);
    for (let i = 1; i < MAX_PHOTOS_PER_LISTING; i++) await addDraftPhoto(agent, one, png, randomUUID(), true);
    await expect(addDraftPhoto(agent, one, png, randomUUID(), true)).rejects.toThrow(/at most/);
  });

  it("go with the draft when it is deleted, leaving every other draft and listing alone", async () => {
    const [gone, kept] = [await started(), await started()];
    const photo = await addDraftPhoto(agent, gone, png, randomUUID(), true);
    const other = await addDraftPhoto(agent, kept, png, randomUUID(), true);
    const listing = await createListing(agent, { ...COMPLETE, StandardStatus: "Active", StreetNumber: randomUUID().slice(0, 8) });
    const listed = await addPhoto(agent, listing.ListingKey, png);
    await deleteDraft(agent, gone);
    expect(await getDraft(agent, gone)).toBeNull();
    expect(await db.select().from(draftPhoto).where(eq(draftPhoto.DraftKey, gone))).toEqual([]);
    expect((await getDraft(agent, kept))!.photos).toEqual([other]);
    expect(await getPhoto(listed.MediaKey)).not.toBeNull();
    // Its file is left for the sweep, as a listing's is.
    expect(existsSync(path.join(mediaDir(), photo.OsmlsStoragePath))).toBe(true);
  });
});
