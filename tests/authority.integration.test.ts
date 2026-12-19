/*
 * Authority over a listing from a position: who has it, how far it reaches,
 * what it shows and allows, how it is recorded, and what takes it away. Each
 * power is tested both ways: for someone it is given to, and for someone it is
 * not. Runs against the test database.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { listingAgreement, member, property, type Member, type Office } from "../src/db/schema";
import { authorityOver, canViewDocument, canViewExpiration, type Viewer } from "../src/lib/access";
import { withBrokerage } from "../src/lib/brokerage";
import { addDocument, getDocumentForViewer, removeDocument, updateDocument } from "../src/lib/documents";
import { sendExpiryNotices } from "../src/lib/expiration";
import { addDays } from "../src/lib/expiration-rules";
import { LEFT_BROKERAGE, NOT_YOURS, addPhoto, agreementEnded, canEdit, createListing, getHistory, getListing, mlsDate, updateListing } from "../src/lib/listings";
import type { Mail } from "../src/lib/mail";
import { createMember, moveMember, setMemberStatus, updateMember } from "../src/lib/members";
import { createOffice, setMainOffice } from "../src/lib/offices";
import { endPosition, givePosition, positionsBearingOn } from "../src/lib/positions";

const run = Date.now();
let staff: Member;
let today: string;
let serial = 0;
const smtp = process.env.SMTP_URL;

const addOffice = async (mainOfficeKey = "") => {
  const n = ++serial;
  return createOffice(staff, { name: `Zz Authority ${run} ${n}`, officeId: `ZA${run}-${n}`, phone: "", city: "", state: "", mainOfficeKey });
};
const add = async (in_: Office, role: "agent" | "brokerage" = "agent") => {
  const n = ++serial;
  return (
    await createMember(staff, { firstName: "Authority", lastName: `Member${n}`, email: `authority-${run}-${n}@osmls.example`, memberId: `ZH${run}-${n}`, role, officeKey: in_.OfficeKey, phone: "" })
  ).member;
};
const give = (who: Member, held: string, at: Office, whole = false) => givePosition(staff, { memberKey: who.MemberKey, position: held, officeKey: at.OfficeKey, whole }, "Appointed");
const end = async (who: Member, at: Office) => endPosition(staff, (await positionsBearingOn(db, at.OfficeKey)).find((p) => p.MemberKey === who.MemberKey)!.PositionKey, "Ended");
const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "400000", ListingContractDate: "2026-01-15",
  StreetNumber: "12", StreetName: `Authority Test Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999",
  BedroomsTotal: "3", BathroomsTotalInteger: "2", ShowingInstructions: "Call the listing agent first.",
  ...changes,
});
/** A listing, and the form as someone would send it back: the same address, and no expiration date unless they give one. */
const listing = async (agent: Member, expires = "2999-12-31") => {
  const StreetNumber = String(++serial);
  const made = await createListing(agent, fields({ StreetNumber, ExpirationDate: expires }));
  return { ...made, edit: (changes: Record<string, unknown> = {}) => fields({ StreetNumber, ...changes }) };
};
const pdf = new TextEncoder().encode("%PDF-1.4\n% authority test\n%%EOF\n");
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const price = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0].ListPrice;
const read = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0];
/** The member as they are now, as a page would load them: with their brokerage and the positions they hold. */
const asLoaded = async (m: Member) => withBrokerage(db, (await db.select().from(member).where(eq(member.MemberKey, m.MemberKey)))[0]);
const capacityOf = async (m: Member, key: string) => authorityOver(await asLoaded(m), await read(key));
/** The firm every test begins from: a main office with two branches, another firm, and people in each. */
const firm = async () => {
  const main = await addOffice();
  const [east, west] = [await addOffice(main.OfficeKey), await addOffice(main.OfficeKey)];
  const other = await addOffice();
  const [agent, colleague, broker, eastManager, westManager, otherBroker] = [await add(east), await add(east), await add(main), await add(east), await add(west), await add(other)];
  const support = await add(east, "brokerage");
  await give(broker, "Responsible Broker", main, true);
  await give(eastManager, "Manager", east);
  await give(westManager, "Manager", west);
  await give(support, "Administrator", east);
  await give(otherBroker, "Responsible Broker", other, true);
  return { main, east, west, other, agent, colleague, broker, eastManager, westManager, otherBroker, support, made: await listing(agent) };
};

beforeAll(async () => {
  delete process.env.SMTP_URL;
  staff = (await db.select().from(member)).find((m) => m.MemberMlsId === "ST0001")!;
  today = await mlsDate(new Date());
  // The rules on expiry as an MLS that has had them a while: one made a moment ago does not reach an agreement that ended before it.
  await db.execute(sql`update "OsmlsExpirationSettings" set "ModificationTimestamp" = now() - interval '40 days' + "Version" * interval '1 second'`);
});
afterAll(async () => {
  process.env.SMTP_URL = smtp;
  await db.execute(sql`update "Member" set "MemberStatus" = 'Inactive' where "MemberMlsId" like ${`ZH${run}-%`}`);
  await pool.end();
});

describe("the rule, on its own", () => {
  const B = "b0000000-0000-4000-8000-000000000001";
  const [OFFICE, ELSEWHERE, OTHER] = ["0ff1ce00-0000-4000-8000-000000000001", "0ff1ce00-0000-4000-8000-000000000002", "b0000000-0000-4000-8000-000000000002"];
  const listed = { ListAgentKey: "a", ListOfficeKey: OFFICE, OsmlsBrokerageKey: B, StandardStatus: "Active" };
  const holder = (changes: Record<string, unknown> = {}, held: Record<string, unknown> = {}) =>
    ({ MemberKey: "m", OfficeKey: ELSEWHERE, OsmlsRole: "agent", MemberStatus: "Active", OsmlsBrokerageKey: B, OsmlsPositions: [{ Position: "Manager", BrokerageKey: B, OfficeKey: OFFICE, ...held }], ...changes }) as Viewer;

  it("gives authority to an active holder, with the listing's brokerage, of a position for its office or the whole brokerage", () => {
    expect(authorityOver(holder(), listed)).toBe("Manager");
    expect(authorityOver(holder({}, { OfficeKey: null }), listed)).toBe("Manager");
    expect(authorityOver(holder({ OsmlsRole: "brokerage" }, { Position: "Administrator" }), listed)).toBe("Administrator");
    // The highest of several.
    expect(authorityOver(holder({ OsmlsPositions: [{ Position: "Administrator", BrokerageKey: B, OfficeKey: OFFICE }, { Position: "Responsible Broker", BrokerageKey: B, OfficeKey: null }] }), listed)).toBe("Responsible Broker");
  });

  it("gives none where any one of those is missing", () => {
    for (const none of [
      null,
      holder({ MemberStatus: "Inactive" }),
      holder({}, { OfficeKey: ELSEWHERE }), // for another office
      holder({}, { BrokerageKey: OTHER }), // in another brokerage
      holder({ OsmlsBrokerageKey: OTHER }), // the holder has left the brokerage
      holder({ OsmlsBrokerageKey: null }),
      holder({ OsmlsBrokerageKey: undefined }), // the holder's brokerage was not loaded
      holder({ OsmlsPositions: undefined }), // their positions were not loaded
      holder({ OsmlsPositions: [] }),
      holder({ OsmlsRole: "brokerage" }), // brokerage staff cannot be a manager
      holder({}, { Position: "Owner" }),
    ]) {
      expect(authorityOver(none, listed)).toBeNull();
      expect(canViewExpiration(none, listed)).toBe(false);
      expect(canViewDocument(none, listed, "Agent Only")).toBe(false);
    }
    // MLS staff act as staff, by correction, and never by a position.
    expect(authorityOver(holder({ OsmlsRole: "staff" }), listed)).toBeNull();
    // A listing held by another brokerage, serviced from the office the position is for.
    expect(authorityOver(holder(), { ...listed, OsmlsBrokerageKey: OTHER })).toBeNull();
  });

  it("shows the date an agreement ends to a responsible broker and a manager, and not to an administrator", () => {
    expect(canViewExpiration(holder({}, { Position: "Responsible Broker" }), listed)).toBe(true);
    expect(canViewExpiration(holder(), listed)).toBe(true);
    expect(canViewExpiration(holder({}, { Position: "Administrator" }), listed)).toBe(false);
    expect(canViewDocument(holder({}, { Position: "Administrator" }), listed, "Agent Only")).toBe(true);
  });
});

describe("working on a listing by a position", () => {
  it("is for those whose position reaches it, and is recorded as theirs, in that position", async () => {
    const f = await firm();
    const key = f.made.ListingKey;
    expect([await capacityOf(f.broker, key), await capacityOf(f.eastManager, key), await capacityOf(f.support, key)]).toEqual(["Responsible Broker", "Manager", "Administrator"]);

    await updateListing(f.agent, key, f.made.edit({ ListPrice: "401000" }));
    await updateListing(f.broker, key, f.made.edit({ ListPrice: "402000" }));
    await updateListing(f.eastManager, key, f.made.edit({ ListPrice: "403000" }));
    await updateListing(f.support, key, f.made.edit({ ListPrice: "404000" }));
    await updateListing(f.eastManager, key, f.made.edit({ ListPrice: "404000", StandardStatus: "Hold" }));
    await addPhoto(f.support, key, jpeg);
    const document = await addDocument(f.broker, key, { bytes: pdf, name: "Agreement.pdf", permission: "Agent Only" });

    const history = (await getHistory(key)).map((h) => h.entry);
    const by = (m: Member, field: string) => history.find((h) => h.ChangedByMemberKey === m.MemberKey && h.FieldName === field)!;
    expect(history.filter((h) => h.FieldName === "ListPrice").map((h) => [h.NewValue, h.ChangedByMemberID, h.OsmlsCapacity, h.OsmlsStaffCorrection])).toEqual([
      ["404000", f.support.MemberMlsId, "Administrator", false],
      ["403000", f.eastManager.MemberMlsId, "Manager", false],
      ["402000", f.broker.MemberMlsId, "Responsible Broker", false],
      // Its own agent acts as its agent.
      ["401000", f.agent.MemberMlsId, null, false],
    ]);
    expect(by(f.eastManager, "StandardStatus")).toMatchObject({ NewValue: "Hold", OsmlsCapacity: "Manager" });
    expect(history.find((h) => h.ChangedByMemberKey === f.support.MemberKey && h.NewValue?.startsWith("Photo"))).toMatchObject({ OsmlsCapacity: "Administrator" });
    expect(history.find((h) => h.ChangedByMemberKey === f.broker.MemberKey && h.NewValue?.includes("Agreement.pdf"))).toMatchObject({ OsmlsCapacity: "Responsible Broker" });
    // The listing is still its agent's: nothing about whose it is has changed.
    expect(await read(key)).toMatchObject({ ListAgentKey: f.agent.MemberKey, ListOfficeKey: f.east.OfficeKey, ListPrice: 404000 });
    await removeDocument(f.eastManager, document.MediaKey);
  });

  it("is refused to everyone else: a colleague, a manager of another office, another brokerage's responsible broker", async () => {
    const f = await firm();
    const key = f.made.ListingKey;
    for (const who of [f.colleague, f.westManager, f.otherBroker]) {
      expect(await capacityOf(who, key)).toBeNull();
      expect(canEdit(await asLoaded(who), await read(key))).toBe(false);
      await expect(updateListing(who, key, f.made.edit({ ListPrice: "1" }))).rejects.toThrow(NOT_YOURS);
      await expect(updateListing(who, key, f.made.edit({ StandardStatus: "Withdrawn" }))).rejects.toThrow(NOT_YOURS);
      await expect(addPhoto(who, key, jpeg)).rejects.toThrow(NOT_YOURS);
      await expect(addDocument(who, key, { bytes: pdf, name: "No.pdf", permission: "Private" })).rejects.toThrow(NOT_YOURS);
    }
    // What a caller says they hold is not gone by: the positions are read again when the change is saved.
    const claiming = { ...(await asLoaded(f.colleague)), OsmlsPositions: [{ Position: "Responsible Broker", BrokerageKey: (await read(key)).OsmlsBrokerageKey, OfficeKey: null }] };
    expect(canEdit(claiming, await read(key))).toBe(true);
    await expect(updateListing(claiming, key, f.made.edit({ ListPrice: "1" }))).rejects.toThrow(NOT_YOURS);
    expect(await price(key)).toBe(400000);
    expect((await getHistory(key)).filter((h) => h.entry.OsmlsCapacity != null)).toEqual([]);
  });

  it("goes no further than the listing's own agent may: not a listing that has ended, and not once its agreement has", async () => {
    const f = await firm();
    await updateListing(staff, f.made.ListingKey, f.made.edit({ StandardStatus: "Canceled" }), "Canceled for the test");
    await expect(updateListing(f.broker, f.made.ListingKey, f.made.edit({ ListPrice: "1" }))).rejects.toThrow("A listing that is Canceled can only be changed by MLS staff.");

    const ended = await listing(f.agent, addDays(today, 30));
    await db.update(listingAgreement).set({ ExpirationDate: addDays(today, -2) }).where(eq(listingAgreement.ListingKey, ended.ListingKey));
    // Told with the date, by those who are shown it; without it, by an administrator.
    for (const who of [f.broker, f.eastManager]) await expect(updateListing(who, ended.ListingKey, ended.edit({ ListPrice: "1" }))).rejects.toThrow(agreementEnded(addDays(today, -2)));
    for (const act of [() => updateListing(f.support, ended.ListingKey, ended.edit({ ListPrice: "1" })), () => addPhoto(f.support, ended.ListingKey, jpeg)]) {
      const refusal = await act().catch((e: Error) => e.message);
      expect(refusal).toBe(agreementEnded(null));
      expect(refusal).not.toContain(addDays(today, -2));
    }
    expect(await price(ended.ListingKey)).toBe(400000);
  });
});

describe("what is confidential", () => {
  it("is shown to those the rule names and to no one else", async () => {
    const f = await firm();
    const key = f.made.ListingKey;
    const document = await addDocument(f.agent, key, { bytes: pdf, name: "Agreement.pdf", permission: "Agent Only" });
    const seen = async (who: Member) => {
      const found = (await getListing(key, who))!;
      return { date: found.expirationDate, documents: found.documents.length, served: (await getDocumentForViewer(who, document.MediaKey)) != null };
    };
    for (const who of [f.agent, f.broker, f.eastManager]) expect(await seen(who)).toEqual({ date: "2999-12-31", documents: 1, served: true });
    // An administrator works on the documents, and is not shown when the agreement ends.
    expect(await seen(f.support)).toEqual({ date: null, documents: 1, served: true });
    for (const who of [f.colleague, f.westManager, f.otherBroker]) expect(await seen(who)).toEqual({ date: null, documents: 0, served: false });
  });

  it("a document is still read, corrected and removed by whoever put it there, whichever of the three it is shown to", async () => {
    const f = await firm();
    const key = f.made.ListingKey;
    // An administrator who is brokerage staff, and so not an agent, is the one any gap would catch.
    for (const who of [f.support, f.eastManager, f.broker]) {
      for (const permission of ["Agent Only", "Office Only", "Private"]) {
        const document = await addDocument(who, key, { bytes: pdf, name: `${permission} by ${who.MemberMlsId}`, permission });
        expect((await getDocumentForViewer(who, document.MediaKey))?.MediaKey).toBe(document.MediaKey);
        expect((await getListing(key, who))!.documents.map((d) => d.MediaKey)).toContain(document.MediaKey);
        await updateDocument(who, document.MediaKey, { name: `Corrected ${permission}`, permission });
        await removeDocument(who, document.MediaKey);
      }
    }
    // "All MLS members" is every active member, of whatever kind, and nobody who is suspended.
    const forAll = await addDocument(f.support, key, { bytes: pdf, name: "For all members", permission: "Private" });
    const stranger = await add(f.other, "brokerage");
    for (const who of [f.colleague, f.otherBroker, stranger, staff]) expect(await getDocumentForViewer(who, forAll.MediaKey)).not.toBeNull();
    expect(await getDocumentForViewer({ ...stranger, MemberStatus: "Inactive" }, forAll.MediaKey)).toBeNull();
    expect(await getDocumentForViewer(null, forAll.MediaKey)).toBeNull();
    // Reading it gives them nothing over it, and the narrower two are still closed to them.
    await expect(removeDocument(stranger, forAll.MediaKey)).rejects.toThrow();
    const forOffice = await addDocument(f.support, key, { bytes: pdf, name: "For the office", permission: "Office Only" });
    for (const who of [f.otherBroker, stranger, f.westManager]) expect(await getDocumentForViewer(who, forOffice.MediaKey)).toBeNull();
    expect(await getDocumentForViewer(f.colleague, forOffice.MediaKey)).not.toBeNull();
  });

  it("the date an agreement ends is changed only by those who are shown it", async () => {
    const f = await firm();
    const key = f.made.ListingKey;
    const dateOf = async () => (await db.select().from(listingAgreement).where(eq(listingAgreement.ListingKey, key)))[0].ExpirationDate;
    await expect(updateListing(f.support, key, f.made.edit({ ExpirationDate: "2999-12-30" }))).rejects.toMatchObject({
      fieldErrors: { ExpirationDate: "Only the listing agent, the responsible broker or a manager, or MLS staff can change the expiration date." },
    });
    // Nor is an administrator told the date by what they are refused: the same answer whatever they send.
    const sooner = await updateListing(f.support, key, f.made.edit({ ExpirationDate: addDays(today, 5) })).catch((e) => JSON.stringify(e.fieldErrors));
    expect(sooner).not.toContain("2999");
    expect(sooner).not.toContain("earlier");
    // Saving without it keeps the date recorded.
    await updateListing(f.support, key, f.made.edit({ ListPrice: "405000" }));
    expect(await dateOf()).toBe("2999-12-31");
    // A manager extends it, as the agent may, and may not bring it forward, as the agent may not.
    const shorter = await listing(f.agent, addDays(today, 30));
    await updateListing(f.eastManager, shorter.ListingKey, shorter.edit({ ExpirationDate: addDays(today, 60) }));
    expect((await getHistory(shorter.ListingKey)).find((h) => h.entry.FieldName === "ExpirationDate")!.entry).toMatchObject({ NewValue: addDays(today, 60), OsmlsCapacity: "Manager" });
    await expect(updateListing(f.eastManager, shorter.ListingKey, shorter.edit({ ExpirationDate: addDays(today, 45) }))).rejects.toMatchObject({
      fieldErrors: { ExpirationDate: "Only MLS staff can move the expiration date earlier." },
    });
  });
});

describe("what takes authority away, at once", () => {
  const refusedNow = async (who: Member, made: { ListingKey: string; edit: (c: Record<string, unknown>) => Record<string, unknown> }, message: string = NOT_YOURS) => {
    await expect(updateListing(who, made.ListingKey, made.edit({ ListPrice: "1" }))).rejects.toThrow(message);
    await expect(addDocument(who, made.ListingKey, { bytes: pdf, name: "No.pdf", permission: "Private" })).rejects.toThrow(message);
    const found = (await getListing(made.ListingKey, who.MemberStatus === "Active" ? who : null))!;
    expect(found.expirationDate).toBeNull();
    expect(await capacityOf(who, made.ListingKey)).toBeNull();
  };

  it("the position ending", async () => {
    const f = await firm();
    await updateListing(f.eastManager, f.made.ListingKey, f.made.edit({ ListPrice: "410000" }));
    await end(f.eastManager, f.east);
    await refusedNow(f.eastManager, f.made);
    // A responsible broker replaced has none from that moment, and the one put in has it.
    const next = await add(f.main);
    await give(next, "Responsible Broker", f.main, true);
    await refusedNow(f.broker, f.made);
    await updateListing(next, f.made.ListingKey, f.made.edit({ ListPrice: "411000" }));
    expect(await price(f.made.ListingKey)).toBe(411000);
  });

  it("a suspension, for as long as it lasts", async () => {
    const f = await firm();
    await setMemberStatus(staff, f.eastManager.MemberKey, "Inactive", "For the test");
    await expect(updateListing(f.eastManager, f.made.ListingKey, f.made.edit({ ListPrice: "1" }))).rejects.toThrow("Your account is suspended. Nothing was saved.");
    expect(await capacityOf(f.eastManager, f.made.ListingKey)).toBeNull();
    expect((await getListing(f.made.ListingKey, await asLoaded(f.eastManager)))?.expirationDate ?? null).toBeNull();
    // The position was kept, so reinstated they have it again.
    await setMemberStatus(staff, f.eastManager.MemberKey, "Active", "For the test");
    await updateListing(f.eastManager, f.made.ListingKey, f.made.edit({ ListPrice: "412000" }));
  });

  it("the holder leaving the brokerage, or becoming a kind of member who cannot hold it", async () => {
    const f = await firm();
    await moveMember(staff, f.eastManager.MemberKey, f.other.OfficeKey, "Joined another firm");
    await refusedNow(f.eastManager, f.made);
    const second = await add(f.east);
    await give(second, "Manager", f.east);
    await updateMember(staff, second.MemberKey, { firstName: second.MemberFirstName, lastName: second.MemberLastName, memberId: second.MemberMlsId, phone: "", role: "brokerage", officeKey: "" });
    await refusedNow(second, f.made);
    // Moving between offices of the one brokerage takes nothing away.
    await moveMember(staff, f.support.MemberKey, f.west.OfficeKey, "To the west office");
    await updateListing(f.support, f.made.ListingKey, f.made.edit({ ListPrice: "413000" }));
  });

  it("the listing's office going to another brokerage: the brokerage that holds the listing keeps it, and the one that received the office has none", async () => {
    const f = await firm();
    await setMainOffice(staff, f.east.OfficeKey, f.other.OfficeKey, "Sold to the other firm", true);
    // The office's own people went with it: its agent, its manager and its administrator have nothing over what they left.
    await refusedNow(f.agent, f.made, LEFT_BROKERAGE);
    await refusedNow(f.eastManager, f.made);
    await refusedNow(f.support, f.made);
    // The firm that received the office has none, though the listing is serviced from an office now its own.
    await refusedNow(f.otherBroker, f.made);
    const newManager = await add(f.east);
    await give(newManager, "Manager", f.east);
    await refusedNow(newManager, f.made);
    // The brokerage that holds the listing still answers for it, through its responsible broker.
    expect(await capacityOf(f.broker, f.made.ListingKey)).toBe("Responsible Broker");
    await updateListing(f.broker, f.made.ListingKey, f.made.edit({ ListPrice: "414000" }));
    expect((await getListing(f.made.ListingKey, f.broker))!.expirationDate).toBe("2999-12-31");
    // A manager of another of its offices still has none: the listing is not serviced from theirs.
    await refusedNow(f.westManager, f.made);
  });
});

describe("telling whoever answers for a listing that its agreement is ending", () => {
  const collect = () => {
    const sent: Mail[] = [];
    return { sent, send: async (m: Mail) => void sent.push(m), about: (id: string) => sent.filter((m) => m.subject.includes(id)).map((m) => m.to) };
  };

  it("is the agent while they can be told, and otherwise the office's responsible broker, or failing that the brokerage's", async () => {
    const f = await firm();
    const soon = () => listing(f.agent, addDays(today, 3));
    const [toAgent, toBrokerage, toOffice, toNobody] = [await soon(), await soon(), await soon(), await soon()];
    const mail = collect();
    const run_ = (only: { ListingKey: string }) =>
      // Each listing is warned about once, so the others are marked as done before this one's turn.
      sendExpiryNotices({ send: async (m) => (m.text.includes(only.ListingKey) ? mail.send(m) : undefined) });

    await run_(toAgent);
    expect(mail.about(toAgent.ListingId)).toEqual([f.agent.MemberEmail]);

    // The agent is suspended: the brokerage's responsible broker is told in their place, and told why.
    for (const l of [toBrokerage, toOffice, toNobody]) await db.update(listingAgreement).set({ OsmlsNoticeSentFor: null }).where(eq(listingAgreement.ListingKey, l.ListingKey));
    await setMemberStatus(staff, f.agent.MemberKey, "Inactive", "For the test");
    await run_(toBrokerage);
    expect(mail.about(toBrokerage.ListingId)).toEqual([f.broker.MemberEmail]);
    expect(mail.sent.at(-1)!.text).toContain(`You are told as the responsible broker: the listing's agent, ${f.agent.MemberFullName}, has left the brokerage or is suspended, and cannot be.`);

    // The office has its own: they are told, and the brokerage's is not.
    for (const l of [toOffice, toNobody]) await db.update(listingAgreement).set({ OsmlsNoticeSentFor: null }).where(eq(listingAgreement.ListingKey, l.ListingKey));
    const ofEast = await add(f.east);
    await give(ofEast, "Responsible Broker", f.east);
    await run_(toOffice);
    expect(mail.about(toOffice.ListingId)).toEqual([ofEast.MemberEmail]);

    // Both suspended: there is no one to tell, nothing is sent, and no manager or administrator is told instead.
    await db.update(listingAgreement).set({ OsmlsNoticeSentFor: null }).where(eq(listingAgreement.ListingKey, toNobody.ListingKey));
    await setMemberStatus(staff, ofEast.MemberKey, "Inactive", "For the test");
    await setMemberStatus(staff, f.broker.MemberKey, "Inactive", "For the test");
    const result = await sendExpiryNotices({ send: mail.send });
    expect(mail.about(toNobody.ListingId)).toEqual([]);
    expect(result.noOne).toBeGreaterThanOrEqual(1);
    // Nobody outside the firm was ever told of any of them.
    const told = new Set(mail.sent.filter((m) => [toAgent, toBrokerage, toOffice, toNobody].some((l) => m.subject.includes(l.ListingId))).map((m) => m.to));
    expect([...told].sort()).toEqual([f.agent.MemberEmail, f.broker.MemberEmail, ofEast.MemberEmail].sort());
  });

  it("is asked again just before each message goes, so nobody is told whose authority ended while the others were being sent", async () => {
    const f = await firm();
    const second = await add(f.east);
    const [one, two] = [await listing(f.agent, addDays(today, 3)), await listing(second, addDays(today, 3))];
    const agents = new Map([[one.ListingKey, f.agent], [two.ListingKey, second]]);
    const mine = (m: Mail) => [...agents.keys()].find((key) => m.text.includes(key));
    const mail = collect();
    let done = false;
    // When the first of the two goes out, the other's agent is suspended, as if by staff at that moment.
    await sendExpiryNotices({
      send: async (m) => {
        const key = mine(m);
        if (!key) return;
        await mail.send(m);
        if (done) return;
        done = true;
        const other = [...agents.keys()].find((k) => k !== key)!;
        await setMemberStatus(staff, agents.get(other)!.MemberKey, "Inactive", "Suspended while notices were going out");
      },
    });
    expect(mail.sent).toHaveLength(2);
    const [first, later] = mail.sent;
    expect(first.to).toBe(agents.get(mine(first)!)!.MemberEmail);
    // The second was not sent to its agent, suspended by then, but to the responsible broker in their place.
    expect(later.to).toBe(f.broker.MemberEmail);
    expect(later.to).not.toBe(agents.get(mine(later)!)!.MemberEmail);
    expect(later.text).toContain("You are told as the responsible broker");
  });

  it("leaves a listing whose date changed meanwhile for the next run, and tells nobody the date it no longer has", async () => {
    const f = await firm();
    const second = await add(f.east);
    const [one, two] = [await listing(f.agent, addDays(today, 3)), await listing(second, addDays(today, 3))];
    const keys = [one.ListingKey, two.ListingKey];
    const mail = collect();
    let done = false;
    await sendExpiryNotices({
      send: async (m) => {
        const key = keys.find((k) => m.text.includes(k));
        if (!key) return;
        await mail.send(m);
        if (done) return;
        done = true;
        await db.update(listingAgreement).set({ ExpirationDate: addDays(today, 90) }).where(eq(listingAgreement.ListingKey, keys.find((k) => k !== key)!));
      },
    });
    expect(mail.sent).toHaveLength(1);
  });
});
