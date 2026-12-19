/*
 * Assistants: how one is appointed under each of the MLS's three settings, what
 * an assistant may and may not do, how it is recorded, and what ends it. The
 * proposal's example 3 as it reads, and the edges: the agent takes a position,
 * the agent leaves, the assistant leaves, either is suspended. Runs against
 * the test database.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/db";
import { assistant, member, property, type Member, type Office } from "../src/db/schema";
import { assistsWith, authorityOver, canViewExpiration, type Viewer } from "../src/lib/access";
import { appointAssistant, assistantsFor, assistantsOfMember, decideAssistant, endAssistant, latestAssistantSettings, nameAssistant, saveAssistantSettings } from "../src/lib/assistants";
import { withBrokerage } from "../src/lib/brokerage";
import { reassignListing } from "../src/lib/changing-hands";
import { addDocument, getDocumentForViewer } from "../src/lib/documents";
import { NOT_YOURS, addPhoto, agreementEnded, createListing, getHistory, getListing, updateListing } from "../src/lib/listings";
import { createMember, getMemberHistory, moveMember, setCapabilities, setMemberStatus, updateMember } from "../src/lib/members";
import { createOffice, setMainOffice } from "../src/lib/offices";
import { givePosition } from "../src/lib/positions";
import { DEFAULT_STATUS_CHANGE_RULES, whoMayChange } from "../src/lib/rules/status";
import { STATUS_CHANGES, changeName, latestStatusChangeSettings, saveStatusChangeSettings } from "../src/lib/status-changes";

const run = Date.now();
let staff: Member;
let serial = 0;
const smtp = process.env.SMTP_URL;

const addOffice = async (mainOfficeKey = "") => {
  const n = ++serial;
  return createOffice(staff, { name: `Zz Assist ${run} ${n}`, officeId: `ZE${run}-${n}`, phone: "", city: "", state: "", mainOfficeKey });
};
const add = async (in_: Office | null, role: "agent" | "brokerage" | "staff" = "agent") => {
  const n = ++serial;
  return (await createMember(staff, { firstName: "Assist", lastName: `Member${n}`, email: `assist-${run}-${n}@osmls.example`, memberId: `ZF${run}-${n}`, role, officeKey: in_?.OfficeKey ?? "", phone: "" })).member;
};
const fields = (changes: Record<string, unknown> = {}) => ({
  StandardStatus: "Active", PropertyType: "Residential", ListPrice: "400000", ListingContractDate: "2026-01-15",
  StreetNumber: "12", StreetName: `Assist Test Way ${run}`, City: "Testville", StateOrProvince: "WA", PostalCode: "98999", BedroomsTotal: "3", BathroomsTotalInteger: "2",
  ...changes,
});
const listing = async (agent: Member) => {
  const StreetNumber = String(++serial);
  const made = await createListing(agent, fields({ StreetNumber, ExpirationDate: "2999-12-31" }));
  return { key: made.ListingKey, edit: (changes: Record<string, unknown> = {}) => fields({ StreetNumber, ...changes }) };
};
const read = async (key: string) => (await db.select().from(property).where(eq(property.ListingKey, key)))[0];
const now = async (m: Member) => withBrokerage(db, (await db.select().from(member).where(eq(member.MemberKey, m.MemberKey)))[0]);
const setting = async (appointedBy: string) => saveAssistantSettings(staff, appointedBy, (await latestAssistantSettings()).version, "For the test");
/** Appointed by MLS staff, whatever the setting: the plain way to have one for a test. */
const appoint = (agent: Member, helper: Member) => appointAssistant(staff, agent.MemberKey, helper.MemberKey, "Appointed for the test");
const open = async (agent: Member, helper: Member) =>
  (await db.select().from(assistant).where(sql`${assistant.AgentKey} = ${agent.MemberKey} and ${assistant.AssistantMemberKey} = ${helper.MemberKey} order by ${assistant.RequestedTimestamp} desc`))[0];
const price = async (key: string) => (await read(key)).ListPrice;
const pdf = new TextEncoder().encode("%PDF-1.4\n% assist test\n%%EOF\n");
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
/** Whether someone can do, and see, what an assistant does and sees of a listing. */
const has = async (who: Member, l: { key: string; edit: (c: Record<string, unknown>) => Record<string, unknown> }) => {
  const before = await price(l.key);
  const changed = await updateListing(who, l.key, l.edit({ ListPrice: String(before + 1000) })).then(() => true, () => false);
  return [changed, (await getListing(l.key, await now(who)))?.expirationDate ?? null];
};
const firm = async () => {
  const main = await addOffice();
  const branch = await addOffice(main.OfficeKey);
  const other = await addOffice();
  const [alex, jordan, sam, broker] = [await add(main), await add(main), await add(branch), await add(main)];
  const riley = await add(main, "brokerage");
  await givePosition(staff, { memberKey: broker.MemberKey, position: "Responsible Broker", officeKey: main.OfficeKey, whole: true }, "Appointed");
  return { main, branch, other, alex, jordan, sam, broker, riley };
};

beforeAll(async () => {
  delete process.env.SMTP_URL;
  staff = (await db.select().from(member)).find((m) => m.MemberMlsId === "ST0001")!;
});
afterAll(async () => {
  await setting("Staff");
  process.env.SMTP_URL = smtp;
  await db.execute(sql`update "Member" set "MemberStatus" = 'Inactive' where "MemberMlsId" like ${`ZF${run}-%`}`);
  await pool.end();
});

describe("an assistant works for several agents (example 3)", () => {
  it("has those agents' own listings and no one else's, and what they do is recorded as theirs, for the agent", async () => {
    const f = await firm();
    const [alexs, jordans, sams] = [await listing(f.alex), await listing(f.jordan), await listing(f.sam)];
    await appoint(f.alex, f.riley);
    await appoint(f.jordan, f.riley);

    // Riley signs in as Riley, and is shown Alex and Jordan.
    expect((await assistantsFor(f.riley))!.assisting.map((a) => a.agentKey).sort()).toEqual([f.alex.MemberKey, f.jordan.MemberKey].sort());
    await updateListing(f.riley, alexs.key, alexs.edit({ ListPrice: "410000" }));
    await addPhoto(f.riley, jordans.key, jpeg);
    const document = await addDocument(f.riley, jordans.key, { bytes: pdf, name: "Disclosure", permission: "Agent Only" });
    const by = async (key: string) => (await getHistory(key)).map((h) => h.entry).filter((h) => h.ChangedByMemberKey === f.riley.MemberKey).map((h) => [h.ChangedByMemberID, h.OsmlsCapacity, h.OsmlsOnBehalfOfMemberID, h.OsmlsStaffCorrection]);
    expect(await by(alexs.key)).toEqual([[f.riley.MemberMlsId, "Assistant", f.alex.MemberMlsId, false]]);
    expect(await by(jordans.key)).toEqual([[f.riley.MemberMlsId, "Assistant", f.jordan.MemberMlsId, false], [f.riley.MemberMlsId, "Assistant", f.jordan.MemberMlsId, false]]);
    // The agents' own changes say nothing of the kind.
    await updateListing(f.alex, alexs.key, alexs.edit({ ListPrice: "411000" }));
    expect((await getHistory(alexs.key))[0].entry).toMatchObject({ ChangedByMemberKey: f.alex.MemberKey, OsmlsCapacity: null, OsmlsOnBehalfOfMemberKey: null });
    // Riley sees the agent's documents, and is not shown when the agreement ends: that is the agent's, the broker's and managers'.
    expect((await getListing(alexs.key, await now(f.riley)))!.expirationDate).toBeNull();
    expect((await getListing(alexs.key, await now(f.alex)))!.expirationDate).toBe("2999-12-31");
    expect(await getDocumentForViewer(await now(f.riley), document.MediaKey)).not.toBeNull();

    // A listing of Sam's, who has not named Riley: read as any member reads it, and nothing changed.
    expect(await has(f.riley, sams)).toEqual([false, null]);
    await expect(updateListing(f.riley, sams.key, sams.edit({ ListPrice: "1" }))).rejects.toThrow(NOT_YOURS);
    await expect(addPhoto(f.riley, sams.key, jpeg)).rejects.toThrow(NOT_YOURS);
    expect(assistsWith(await now(f.riley), await read(sams.key))).toBeNull();
    // Nor can an assistant enter a listing, or move one: they have the agent's listings, not the agent's place.
    await expect(createListing(f.riley, fields({ StreetNumber: "999", ExpirationDate: "2999-12-31" }))).rejects.toThrow("Only agents can enter listings.");
    await expect(reassignListing(f.riley, alexs.key, f.jordan.MemberKey, "No")).rejects.toThrow("Not found.");

    // Alex removes Riley. At the next request Riley has nothing of Alex's, and still has Jordan's.
    await endAssistant(f.alex, (await open(f.alex, f.riley)).AssistantKey);
    expect(await has(f.riley, alexs)).toEqual([false, null]);
    expect(await has(f.riley, jordans)).toEqual([true, null]);
    // What Riley did for Alex is still on record as Riley's, for Alex.
    expect(await by(alexs.key)).toEqual([[f.riley.MemberMlsId, "Assistant", f.alex.MemberMlsId, false]]);
  });

  it("cannot make a status change kept for the office, because the agent cannot", async () => {
    const f = await firm();
    const made = await listing(f.alex);
    await appoint(f.alex, f.riley);
    const rules = await latestStatusChangeSettings();
    const form = (differing: Record<string, string>) => ({ ...Object.fromEntries(STATUS_CHANGES.map(([from, to]) => [changeName(from, to), whoMayChange(DEFAULT_STATUS_CHANGE_RULES, from, to)])), ...differing });
    await saveStatusChangeSettings(staff, form({ "Active to Withdrawn": "Office" }), rules.version, "For the test");
    try {
      const refusal = { fieldErrors: { StandardStatus: "Only the responsible broker or a manager can change a listing from Active to Withdrawn." } };
      await expect(updateListing(f.alex, made.key, made.edit({ StandardStatus: "Withdrawn" }))).rejects.toMatchObject(refusal);
      await expect(updateListing(f.riley, made.key, made.edit({ StandardStatus: "Withdrawn" }))).rejects.toMatchObject(refusal);
      // What the agent may do, the assistant may: a change still the agent's.
      await updateListing(f.riley, made.key, made.edit({ StandardStatus: "Hold" }));
      expect((await getHistory(made.key))[0].entry).toMatchObject({ NewValue: "Hold", OsmlsCapacity: "Assistant", OsmlsOnBehalfOfMemberKey: f.alex.MemberKey });
    } finally {
      await saveStatusChangeSettings(staff, form({}), (await latestStatusChangeSettings()).version, "As shipped");
    }
  });
});

describe("what an assistant never gets", () => {
  it("the date an agreement ends: not shown, not changed, and not told by a refusal; unless by a managing position of their own", async () => {
    const f = await firm();
    const made = await listing(f.alex);
    await appoint(f.alex, f.riley);
    const date = async () => (await db.execute(sql`select "ExpirationDate"::text as d from "OsmlsListingAgreement" where "ListingKey" = ${made.key}`)).rows[0].d;
    expect(canViewExpiration(await now(f.riley), await read(made.key))).toBe(false);
    // Extending it, or bringing it forward: the same refusal, which says nothing of the date there is.
    for (const sent of ["2999-12-30", "3000-06-30", "2027-01-01"]) {
      const refusal = await updateListing(f.riley, made.key, made.edit({ ExpirationDate: sent })).catch((e) => JSON.stringify(e.fieldErrors));
      expect(refusal).toBe(JSON.stringify({ ExpirationDate: "Only the listing agent, the responsible broker or a manager, or MLS staff can change the expiration date." }));
    }
    // Saving without it keeps the date, and the change is still theirs to make.
    await updateListing(f.riley, made.key, made.edit({ ListPrice: "402000" }));
    expect(await date()).toBe("2999-12-31");
    // Once the agreement has run out, they are told so without the date.
    const ended = await listing(f.alex);
    await db.execute(sql`update "OsmlsListingAgreement" set "ExpirationDate" = current_date - 3 where "ListingKey" = ${ended.key}`);
    await db.execute(sql`update "OsmlsExpirationSettings" set "ModificationTimestamp" = now() - interval '40 days' + "Version" * interval '1 second'`);
    expect(await updateListing(f.riley, ended.key, ended.edit({ ListPrice: "1" })).catch((e: Error) => e.message)).toBe(agreementEnded(null));

    // Jordan assists Alex and is also a manager of the office: shown the date, and able to extend it, by that position.
    await appoint(f.alex, f.jordan);
    expect(canViewExpiration(await now(f.jordan), await read(made.key))).toBe(false);
    await givePosition(staff, { memberKey: f.jordan.MemberKey, position: "Manager", officeKey: f.main.OfficeKey }, "Appointed");
    expect((await getListing(made.key, await now(f.jordan)))!.expirationDate).toBe("2999-12-31");
    await updateListing(f.jordan, made.key, made.edit({ ExpirationDate: "3000-06-30" }));
    expect(await date()).toBe("3000-06-30");
    expect((await getHistory(made.key)).find((h) => h.entry.FieldName === "ExpirationDate")!.entry).toMatchObject({ OsmlsCapacity: "Manager", OsmlsOnBehalfOfMemberKey: null });
    // An administrator who also assists is shown it by neither.
    const support = await add(f.main, "brokerage");
    await givePosition(staff, { memberKey: support.MemberKey, position: "Administrator", officeKey: f.main.OfficeKey }, "Appointed");
    await appoint(f.alex, support);
    expect((await getListing(made.key, await now(support)))!.expirationDate).toBeNull();
  });

  it("nothing from a position the agent holds: the agent made responsible broker, the assistant still has that one person's own listings", async () => {
    const f = await firm();
    const [jordans, alexs, sams] = [await listing(f.jordan), await listing(f.alex), await listing(f.sam)];
    await appoint(f.jordan, f.riley);
    // Jordan becomes responsible broker of the whole brokerage, in place of the one there was, and a manager of the branch besides.
    await givePosition(staff, { memberKey: f.jordan.MemberKey, position: "Responsible Broker", officeKey: f.main.OfficeKey, whole: true }, "Promoted");
    await givePosition(staff, { memberKey: f.jordan.MemberKey, position: "Manager", officeKey: f.branch.OfficeKey }, "And the branch");
    // Jordan can now act on every listing of the brokerage.
    for (const l of [alexs, sams]) expect(authorityOver(await now(f.jordan), await read(l.key))).toBe("Responsible Broker");
    await updateListing(f.jordan, alexs.key, alexs.edit({ ListPrice: "420000" }));

    // Riley has Jordan's own listing as before, and none of the office's others: not to change, and not to see.
    expect(await has(f.riley, jordans)).toEqual([true, null]);
    for (const l of [alexs, sams]) {
      expect(await has(f.riley, l)).toEqual([false, null]);
      await expect(updateListing(f.riley, l.key, l.edit({ ListPrice: "1" }))).rejects.toThrow(NOT_YOURS);
      await expect(addDocument(f.riley, l.key, { bytes: pdf, name: "No", permission: "Private" })).rejects.toThrow(NOT_YOURS);
      expect([authorityOver(await now(f.riley), await read(l.key)), assistsWith(await now(f.riley), await read(l.key))]).toEqual([null, null]);
    }
    // Nor what a responsible broker does: reassigning, even Jordan's own listing.
    await expect(reassignListing(f.riley, jordans.key, f.alex.MemberKey, "No")).rejects.toThrow("Not found.");
    await expect(reassignListing(f.riley, alexs.key, f.jordan.MemberKey, "No")).rejects.toThrow("Not found.");
    // A listing Jordan is given as broker's choice becomes Jordan's own, and so Riley's to assist with; one Jordan merely has authority over does not.
    await reassignListing(f.jordan, alexs.key, f.jordan.MemberKey, "Taking it myself");
    expect(await has(f.riley, alexs)).toEqual([true, null]);
    expect(await has(f.riley, sams)).toEqual([false, null]);
  });

  it("nothing passed along: if Alex assists Jordan and Riley assists Alex, Riley has Alex's own listings and nothing of Jordan's", async () => {
    const f = await firm();
    const [alexs, jordans] = [await listing(f.alex), await listing(f.jordan)];
    await appoint(f.jordan, f.alex);
    await appoint(f.alex, f.riley);
    expect(await has(f.alex, jordans)).toEqual([true, null]);
    expect(await has(f.riley, alexs)).toEqual([true, null]);
    expect(await has(f.riley, jordans)).toEqual([false, null]);
    await expect(updateListing(f.riley, jordans.key, jordans.edit({ ListPrice: "1" }))).rejects.toThrow(NOT_YOURS);
    // What Alex does for Jordan is Alex's, for Jordan.
    expect((await getHistory(jordans.key))[0].entry).toMatchObject({ ChangedByMemberKey: f.alex.MemberKey, OsmlsCapacity: "Assistant", OsmlsOnBehalfOfMemberKey: f.jordan.MemberKey });
  });

  it("nothing from what they claim: what a caller says they assist with is read again when the change is saved", async () => {
    const f = await firm();
    const made = await listing(f.sam);
    const claiming = { ...(await now(f.riley)), OsmlsAssists: [{ AgentKey: f.sam.MemberKey, AgentMlsId: f.sam.MemberMlsId, BrokerageKey: (await read(made.key)).OsmlsBrokerageKey, agentCanAct: true }] };
    expect(assistsWith(claiming, await read(made.key))).not.toBeNull();
    await expect(updateListing(claiming, made.key, made.edit({ ListPrice: "1" }))).rejects.toThrow(NOT_YOURS);
    expect(await price(made.key)).toBe(400000);
  });

  it("the rule, on its own: every one of its conditions is needed", () => {
    const B = "b0000000-0000-4000-8000-000000000001";
    const listed = { ListAgentKey: "agent", OsmlsBrokerageKey: B };
    const helper = (changes: Record<string, unknown> = {}, assists: Record<string, unknown> = {}) =>
      ({ MemberKey: "helper", OfficeKey: "o", OsmlsRole: "brokerage", MemberStatus: "Active", OsmlsBrokerageKey: B, OsmlsAssists: [{ AgentKey: "agent", AgentMlsId: "A1", BrokerageKey: B, agentCanAct: true, ...assists }], ...changes }) as Viewer;
    expect(assistsWith(helper(), listed)).toMatchObject({ AgentKey: "agent" });
    expect(assistsWith(helper({ OsmlsRole: "agent" }), listed)).not.toBeNull();
    for (const none of [
      null,
      helper({ MemberStatus: "Inactive" }),
      helper({ OsmlsRole: "staff" }),
      helper({ OsmlsBrokerageKey: "other" }), // the assistant has left the brokerage
      helper({ OsmlsBrokerageKey: null }),
      helper({ OsmlsAssists: undefined }), // not loaded
      helper({ OsmlsAssists: [] }),
      helper({}, { agentCanAct: false }), // the agent is suspended, or has left
      helper({}, { AgentKey: "someone else" }),
      helper({}, { BrokerageKey: "other" }),
    ])
      expect(assistsWith(none, listed)).toBeNull();
    // A listing the agent is named on that another brokerage holds.
    expect(assistsWith(helper(), { ...listed, OsmlsBrokerageKey: "other" })).toBeNull();
  });
});

describe("what ends an appointment", () => {
  const gone = async (f: Awaited<ReturnType<typeof firm>>, made: Awaited<ReturnType<typeof listing>>, reason: string) => {
    expect((await open(f.alex, f.riley)).Status).toBe("Ended");
    expect(assistsWith(await now(f.riley), await read(made.key))).toBeNull();
    const rows = (who: Member) => getMemberHistory(staff, who.MemberKey).then((h) => h!.filter((r) => r.entry.FieldName === "OsmlsAssistant").map((r) => [r.entry.ChangeType, r.entry.OsmlsCorrectionReason]));
    expect((await rows(f.alex))[0]).toEqual(["Assistant Ended", reason]);
    expect((await rows(f.riley))[0]).toEqual(["Assistant Ended", reason]);
  };

  it("the agent is suspended: the assistant has nothing, and has nothing again when the agent is reinstated until appointed again", async () => {
    const f = await firm();
    const made = await listing(f.alex);
    await appoint(f.alex, f.riley);
    await setMemberStatus(staff, f.alex.MemberKey, "Inactive", "Licence lapsed");
    expect(await has(f.riley, made)).toEqual([false, null]);
    await gone(f, made, "Suspended. Licence lapsed");
    await setMemberStatus(staff, f.alex.MemberKey, "Active", "Renewed");
    expect(await has(f.riley, made)).toEqual([false, null]);
    await appoint(f.alex, f.riley);
    expect(await has(f.riley, made)).toEqual([true, null]);
  });

  it("the assistant is suspended", async () => {
    const f = await firm();
    const made = await listing(f.alex);
    await appoint(f.alex, f.riley);
    await setMemberStatus(staff, f.riley.MemberKey, "Inactive", "Left the firm");
    await expect(updateListing(f.riley, made.key, made.edit({ ListPrice: "1" }))).rejects.toThrow("Your account is suspended. Nothing was saved.");
    await gone(f, made, "Suspended. Left the firm");
    await setMemberStatus(staff, f.riley.MemberKey, "Active", "Back");
    expect(await has(f.riley, made)).toEqual([false, null]);
  });

  it("the agent leaves the brokerage: the assistant does not follow them, and keeps nothing of what they left", async () => {
    const f = await firm();
    const made = await listing(f.alex);
    await appoint(f.alex, f.riley);
    await moveMember(staff, f.alex.MemberKey, f.other.OfficeKey, "Joined another firm");
    expect(await has(f.riley, made)).toEqual([false, null]);
    await gone(f, made, "Left the brokerage. Joined another firm");
    // Not at the new firm either: a new listing of Alex's there is not Riley's.
    const there = await listing((await now(f.alex)) as Member);
    expect(await has(f.riley, there)).toEqual([false, null]);
    // Moving between offices of the one brokerage ends nothing.
    await appoint(f.jordan, f.riley);
    const jordans = await listing(f.jordan);
    await moveMember(staff, f.jordan.MemberKey, f.branch.OfficeKey, "To the branch");
    expect((await open(f.jordan, f.riley)).Status).toBe("Active");
    expect(await has(f.riley, jordans)).toEqual([true, null]);
  });

  it("the assistant leaves the brokerage", async () => {
    const f = await firm();
    const made = await listing(f.alex);
    await appoint(f.alex, f.riley);
    await moveMember(staff, f.riley.MemberKey, f.other.OfficeKey, "Joined another firm");
    expect(await has(f.riley, made)).toEqual([false, null]);
    await gone(f, made, "Left the brokerage. Joined another firm");
  });

  it("either becoming a kind of member who cannot be part of one, and their office going to another brokerage", async () => {
    const f = await firm();
    const made = await listing(f.alex);
    const details = (m: Member, role: string) => ({ firstName: m.MemberFirstName, lastName: m.MemberLastName, memberId: m.MemberMlsId, phone: "", role, officeKey: "" });
    // The assisting agent becomes brokerage staff: still able to assist. The assisted agent becoming one has no listings to assist with.
    await appoint(f.alex, f.jordan);
    await updateMember(staff, f.jordan.MemberKey, details(f.jordan, "brokerage"));
    expect((await open(f.alex, f.jordan)).Status).toBe("Active");
    await appoint(f.sam, f.riley);
    await updateMember(staff, f.sam.MemberKey, details(f.sam, "brokerage"));
    expect((await open(f.sam, f.riley)).Status).toBe("Ended");
    // Made MLS staff, they are part of none.
    await updateMember(staff, f.jordan.MemberKey, details(f.jordan, "staff"));
    expect((await open(f.alex, f.jordan)).Status).toBe("Ended");
    // The whole office goes to another brokerage, agent and assistant together: the appointment was in the brokerage they left.
    const branchAgent = await add(f.branch);
    const branchHelper = await add(f.branch, "brokerage");
    const theirs = await listing(branchAgent);
    await appoint(branchAgent, branchHelper);
    await setMainOffice(staff, f.branch.OfficeKey, f.other.OfficeKey, "Sold", true);
    expect((await open(branchAgent, branchHelper)).Status).toBe("Ended");
    expect(await has(branchHelper, theirs)).toEqual([false, null]);
    expect(await price(made.key)).toBe(400000);
  });
});

describe("how an assistant is appointed", () => {
  it("is a setting for staff who manage settings, with a reason; as installed, only MLS staff appoint", async () => {
    const [first] = await db.execute(sql`select "AppointedBy" from "OsmlsAssistantSettings" where "Version" = 1`).then((r) => r.rows);
    expect(first.AppointedBy).toBe("Staff");
    const f = await firm();
    const current = await latestAssistantSettings();
    for (const who of [f.alex, f.broker, null]) await expect(saveAssistantSettings(who, "Agent", current.version, "No")).rejects.toThrow("Not found.");
    await expect(saveAssistantSettings(staff, "Anyone", current.version, "Why")).rejects.toThrow("Choose who appoints an assistant.");
    await expect(saveAssistantSettings(staff, "Agent", current.version, "")).rejects.toThrow("Give a reason.");
    await expect(saveAssistantSettings(staff, current.appointedBy === "Agent" ? "Broker" : "Agent", current.version - 1, "Why")).rejects.toThrow("Someone else changed this setting");
  });

  it("Staff: an agent cannot name one; staff who manage members can, between two active people of one brokerage", async () => {
    await setting("Staff");
    const f = await firm();
    await expect(nameAssistant(f.alex, f.riley.MemberKey)).rejects.toThrow("At this MLS, assistants are appointed by MLS staff.");
    const limited = await add(null, "staff");
    await setCapabilities(staff, limited.MemberKey, ["offices", "settings"], "For the test");
    const [withoutMembers] = await db.select().from(member).where(eq(member.MemberKey, limited.MemberKey));
    for (const who of [f.alex, f.broker, withoutMembers, null]) {
      await expect(appointAssistant(who, f.alex.MemberKey, f.riley.MemberKey, "No")).rejects.toThrow("Not found.");
      expect(await assistantsOfMember(who, f.alex.MemberKey)).toBeNull();
    }
    const outsider = await add(f.other, "brokerage");
    await expect(appointAssistant(staff, f.alex.MemberKey, f.riley.MemberKey, " ")).rejects.toThrow("Give a reason.");
    await expect(appointAssistant(staff, f.alex.MemberKey, outsider.MemberKey, "Why")).rejects.toThrow("is not with the same brokerage");
    await expect(appointAssistant(staff, f.alex.MemberKey, f.alex.MemberKey, "Why")).rejects.toThrow("Nobody is their own assistant.");
    await expect(appointAssistant(staff, f.riley.MemberKey, f.alex.MemberKey, "Why")).rejects.toThrow("is not an agent, and has no listings to be assisted with.");
    await expect(appointAssistant(staff, f.alex.MemberKey, staff.MemberKey, "Why")).rejects.toThrow("is MLS staff, and cannot be an assistant.");
    expect(await open(f.alex, f.riley)).toBeUndefined();
    await appoint(f.alex, f.riley);
    await expect(appoint(f.alex, f.riley)).rejects.toThrow("is already");
    expect((await assistantsOfMember(staff, f.alex.MemberKey))!.map((a) => [a.Status, a.assistantKey])).toEqual([["Active", f.riley.MemberKey]]);
  });

  it("Agent: it takes effect when the agent names them, and only the agent names their own", async () => {
    await setting("Agent");
    const f = await firm();
    const made = await listing(f.alex);
    for (const who of [f.riley, null, staff]) await expect(nameAssistant(who, f.riley.MemberKey)).rejects.toThrow("Not found.");
    expect(await nameAssistant(f.alex, f.riley.MemberKey)).toBe("Active");
    expect(await has(f.riley, made)).toEqual([true, null]);
    await expect(nameAssistant(f.alex, f.riley.MemberKey)).rejects.toThrow("is already your assistant");
    // Naming is for oneself: Jordan naming Riley gives Riley Jordan's listings, never Alex giving Riley Jordan's.
    const shownTo = (await assistantsFor(f.alex))!;
    expect(shownTo.mine.map((a) => a.assistantKey)).toEqual([f.riley.MemberKey]);
    expect(shownTo.candidates.map((c) => c.MemberKey)).not.toContain(f.riley.MemberKey);
    expect(shownTo.candidates.map((c) => c.MemberKey)).not.toContain(f.alex.MemberKey);
  });

  it("Broker: it waits, counting for nothing, until a responsible broker or manager with reach approves or declines", async () => {
    await setting("Broker");
    const f = await firm();
    const made = await listing(f.alex);
    expect(await nameAssistant(f.alex, f.riley.MemberKey)).toBe("Requested");
    expect(await has(f.riley, made)).toEqual([false, null]);
    const key = (await open(f.alex, f.riley)).AssistantKey;
    // Not the agent, the assistant, a colleague, or a manager of another office.
    const branchManager = await add(f.branch);
    await givePosition(staff, { memberKey: branchManager.MemberKey, position: "Manager", officeKey: f.branch.OfficeKey }, "Appointed");
    for (const who of [f.alex, f.riley, f.jordan, branchManager, null]) await expect(decideAssistant(who, key, true)).rejects.toThrow("Not found.");
    expect((await assistantsFor(branchManager))!.inReach).toEqual([]);
    expect((await assistantsFor(f.broker))!.inReach.map((a) => [a.Status, a.agentKey, a.assistantKey])).toEqual([["Requested", f.alex.MemberKey, f.riley.MemberKey]]);

    await decideAssistant(f.broker, key, true);
    expect(await has(f.riley, made)).toEqual([true, null]);
    await expect(decideAssistant(f.broker, key, false)).rejects.toThrow("That request has already been dealt with.");
    // Declined, it never counts.
    expect(await nameAssistant(f.jordan, f.riley.MemberKey)).toBe("Requested");
    await decideAssistant(f.broker, (await open(f.jordan, f.riley)).AssistantKey, false);
    expect((await open(f.jordan, f.riley)).Status).toBe("Declined");
    // A request still waiting when the MLS changes to "MLS staff appoint" is held to that: declined, yes; approved, no.
    const second = await add(f.main, "brokerage");
    expect(await nameAssistant(f.alex, second.MemberKey)).toBe("Requested");
    const waiting = (await open(f.alex, second)).AssistantKey;
    await setting("Staff");
    await expect(decideAssistant(f.broker, waiting, true)).rejects.toThrow("At this MLS, assistants are now appointed by MLS staff.");
    expect((await open(f.alex, second)).Status).toBe("Requested");
    expect(assistsWith(await now(second), await read(made.key))).toBeNull();
    // The one approved before the change stands.
    expect((await open(f.alex, f.riley)).Status).toBe("Active");
    expect(await has(f.riley, made)).toEqual([true, null]);
    // MLS staff make it, which is the policy now; or the broker declines it.
    await appoint(f.alex, second);
    expect((await open(f.alex, second)).Status).toBe("Active");
    const third = await add(f.main, "brokerage");
    await setting("Broker");
    expect(await nameAssistant(f.alex, third.MemberKey)).toBe("Requested");
    await setting("Staff");
    await decideAssistant(f.broker, (await open(f.alex, third)).AssistantKey, false);
    expect((await open(f.alex, third)).Status).toBe("Declined");
    // Changed to "the agent", a waiting request can be approved: the agent could simply name them again.
    await setting("Broker");
    const fourth = await add(f.main, "brokerage");
    await nameAssistant(f.alex, fourth.MemberKey);
    await setting("Agent");
    await decideAssistant(f.broker, (await open(f.alex, fourth)).AssistantKey, true);
    expect((await open(f.alex, fourth)).Status).toBe("Active");
    await setting("Broker");
    // A request is not approved for someone suspended meanwhile: it was ended with the suspension.
    expect(await nameAssistant(f.sam, f.riley.MemberKey)).toBe("Requested");
    const sams = (await open(f.sam, f.riley)).AssistantKey;
    await setMemberStatus(staff, f.sam.MemberKey, "Inactive", "For the test");
    await expect(decideAssistant(f.broker, sams, true)).rejects.toThrow("That request has already been dealt with.");
  });

  it("whichever it is, the agent, a broker or manager with reach, and staff can each end one; nobody else", async () => {
    await setting("Agent");
    const f = await firm();
    const made = await listing(f.alex);
    const again = async () => {
      await nameAssistant(f.alex, f.riley.MemberKey);
      return (await open(f.alex, f.riley)).AssistantKey;
    };
    let key = await again();
    for (const who of [f.riley, f.jordan, f.sam, null]) await expect(endAssistant(who, key)).rejects.toThrow("Not found.");
    expect(await has(f.riley, made)).toEqual([true, null]);
    for (const who of [f.alex, f.broker, staff]) {
      await endAssistant(who, key);
      expect(await has(f.riley, made)).toEqual([false, null]);
      key = await again();
    }
    // Changing the setting ends nothing that was made.
    await setting("Staff");
    expect(await has(f.riley, made)).toEqual([true, null]);
  });
});
