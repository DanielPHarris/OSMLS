import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type Tx } from "../db";
import { assistant, assistantSettings, member, office, property, type Member } from "../db/schema";
import { can, isActive, managesListing, type Viewer } from "./access";
import { withBrokerage } from "./brokerage";
import { ListingError } from "./listings";
import { STANDARD_STATUSES } from "./lookups";
import { isTerminal } from "./rules/status";
import { checkedReason, recordChanges, takeAuthorityTurn } from "./members";
import { SettingsMovedOn } from "./settings";

/*
 * Assistants: who is appointed to whom, and how.
 *
 * An assistant is appointed to one agent, and may then do to that agent's own
 * listings what the agent may do as their agent (access.ts, assistsWith, which
 * is where the bounds are kept). This file only makes and ends appointments.
 *
 * How one is made is the MLS's setting: by the agent alone; by the agent with
 * the approval of a responsible broker or manager; or by MLS staff. Whichever
 * it is, the agent, a responsible broker or manager whose position reaches the
 * agent's office, and MLS staff can each end one.
 *
 * An appointment is between two people in one brokerage. It ends, on record,
 * when either of them is suspended or leaves that brokerage, and has to be
 * made again: it does not follow anyone to another firm or come back by
 * itself with a reinstatement.
 */

export const APPOINTED_BY = ["Agent", "Broker", "Staff"] as const;
export type AppointedBy = (typeof APPOINTED_BY)[number];
export const APPOINTED_BY_TEXT: Record<AppointedBy, string> = {
  Agent: "The agent: an appointment takes effect when the agent names their assistant",
  Broker: "The broker: the agent names their assistant, and a responsible broker or manager approves",
  Staff: "MLS staff: only MLS staff appoint an assistant",
};

const notFound = () => new ListingError("Not found.");
const isKey = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const refuse = (message: string, field: string): never => {
  throw new ListingError(message, { [field]: message });
};
const named = (m: Pick<Member, "MemberFullName" | "MemberMlsId">) => `${m.MemberFullName} (${m.MemberMlsId})`;

// ---- The setting ----

export type AssistantSettings = { version: number; appointedBy: AppointedBy };

export async function latestAssistantSettings(reader: Pick<typeof db, "select"> = db): Promise<AssistantSettings> {
  const [row] = await reader.select().from(assistantSettings).orderBy(desc(assistantSettings.Version)).limit(1);
  if (!row) throw new Error("There are no assistant settings. Run the database migrations.");
  return { version: row.Version, appointedBy: row.AppointedBy as AppointedBy };
}

/** Every change to the setting, newest first. Null for anyone who may not change it. */
export async function getAssistantSettingsHistory(actor: Member | null) {
  if (!can(actor, "settings")) return null;
  const rows = await db
    .select({ row: assistantSettings, by: member.MemberFullName })
    .from(assistantSettings)
    .leftJoin(member, eq(member.MemberKey, assistantSettings.ChangedByMemberKey))
    .orderBy(desc(assistantSettings.Version));
  return rows.map(({ row, by }) => ({ version: row.Version, at: row.ModificationTimestamp, by, reason: row.Reason, appointedBy: row.AppointedBy as AppointedBy }));
}

/**
 * Changes how assistants are appointed, with a reason. It decides how the next
 * appointment is made, including one asked for earlier and not yet approved.
 * Those already made stand.
 */
export async function saveAssistantSettings(actor: Member | null, appointedBy: unknown, basedOn: unknown, reason: unknown): Promise<AssistantSettings> {
  if (!can(actor, "settings")) throw notFound();
  if (!(APPOINTED_BY as readonly unknown[]).includes(appointedBy)) refuse("Choose who appoints an assistant.", "appointedBy");
  const why = checkedReason(reason);
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await acting(tx, actor);
    if (!can(by, "settings")) throw notFound();
    const current = await latestAssistantSettings(tx);
    if (Number(basedOn) !== current.version) throw new SettingsMovedOn("Someone else changed this setting while you were editing. The current one is shown; make your change again.");
    if (current.appointedBy === appointedBy) return current;
    await tx.insert(assistantSettings).values({ Version: current.version + 1, AppointedBy: appointedBy as AppointedBy, ChangedByMemberKey: by.MemberKey, Reason: why });
    return latestAssistantSettings(tx);
  });
}

// ---- Making and ending appointments ----

/** The member acting, as they are now, inside the turn every change to anyone's standing takes. */
async function acting(tx: Tx, actor: Viewer): Promise<Member> {
  const [now] = actor ? await tx.select().from(member).where(eq(member.MemberKey, actor.MemberKey)) : [];
  if (!now || now.MemberStatus !== "Active") throw notFound();
  return now;
}

type Pair = { agent: Member; helper: Member; brokerageKey: string };

/** The two people an appointment would be between, checked: an active agent, and an active agent or brokerage staff of the same brokerage. */
async function pair(tx: Tx, agentKey: unknown, assistantKey: unknown): Promise<Pair> {
  const [agent] = isKey(agentKey) ? await tx.select().from(member).where(eq(member.MemberKey, agentKey)).for("update") : [];
  if (!agent) return refuse("Choose the agent.", "agentKey");
  if (agent.OsmlsRole !== "agent") refuse(`${agent.MemberFullName} is not an agent, and has no listings to be assisted with.`, "agentKey");
  if (agent.MemberStatus !== "Active") refuse(`${agent.MemberFullName} is suspended.`, "agentKey");
  const [helper] = isKey(assistantKey) ? await tx.select().from(member).where(eq(member.MemberKey, assistantKey)).for("update") : [];
  if (!helper) return refuse("Choose the assistant.", "assistantKey");
  if (helper.MemberKey === agent.MemberKey) refuse("Nobody is their own assistant.", "assistantKey");
  if (helper.OsmlsRole !== "agent" && helper.OsmlsRole !== "brokerage") refuse(`${helper.MemberFullName} is MLS staff, and cannot be an assistant.`, "assistantKey");
  if (helper.MemberStatus !== "Active") refuse(`${helper.MemberFullName} is suspended.`, "assistantKey");
  const offices = await tx.select().from(office).where(inArray(office.OfficeKey, [agent.OfficeKey ?? "", helper.OfficeKey ?? ""].filter(Boolean)));
  const brokerageOf = (m: Member) => offices.find((o) => o.OfficeKey === m.OfficeKey)?.OsmlsBrokerageKey ?? null;
  const brokerageKey = brokerageOf(agent);
  if (!brokerageKey) return refuse(`${agent.MemberFullName} has no office.`, "agentKey");
  if (brokerageOf(helper) !== brokerageKey) refuse(`${helper.MemberFullName} is not with the same brokerage as ${agent.MemberFullName}. An assistant belongs to the agent's own brokerage.`, "assistantKey");
  return { agent, helper, brokerageKey };
}

type Step = "Assistant Requested" | "Assistant Appointed" | "Assistant Declined" | "Assistant Ended";

/** Writes one step of an appointment into both people's histories. */
async function record(tx: Tx, by: Member, agent: Member, helper: Member, step: Step, reason: string | null): Promise<void> {
  const over = step === "Assistant Declined" || step === "Assistant Ended";
  for (const [whose, text] of [[agent, `Assisted by ${named(helper)}`], [helper, `Assistant to ${named(agent)}`]] as const) {
    await recordChanges(tx, by, "Member", { key: whose.MemberKey, id: whose.MemberMlsId }, [
      { field: "OsmlsAssistant", previous: over ? text : null, next: over ? null : text, type: step, reason: reason ?? undefined },
    ]);
  }
}

async function open(tx: Tx, p: Pair) {
  const [row] = await tx
    .select()
    .from(assistant)
    .where(and(eq(assistant.AgentKey, p.agent.MemberKey), eq(assistant.AssistantMemberKey, p.helper.MemberKey), inArray(assistant.Status, ["Requested", "Active"])))
    .for("update");
  return row ?? null;
}

/** Whether a member answers for an agent: a responsible broker or manager whose own position reaches the agent's office. */
const answersFor = (who: Viewer, agent: Pick<Member, "OfficeKey">, brokerageKey: string): boolean =>
  agent.OfficeKey != null && managesListing(who, { ListOfficeKey: agent.OfficeKey, OsmlsBrokerageKey: brokerageKey });

/**
 * An agent names their assistant. What happens next is the MLS's setting: the
 * appointment takes effect at once; or it waits, counting for nothing, until a
 * responsible broker or manager approves it; or it is refused, because only
 * MLS staff appoint. Returns which.
 */
export async function nameAssistant(actor: Viewer, assistantKey: unknown): Promise<"Active" | "Requested"> {
  if (!isActive(actor) || actor.OsmlsRole !== "agent") throw notFound();
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await acting(tx, actor);
    if (by.OsmlsRole !== "agent") throw notFound();
    const { appointedBy } = await latestAssistantSettings(tx);
    if (appointedBy === "Staff") throw new ListingError("At this MLS, assistants are appointed by MLS staff. Ask them to appoint yours.");
    const p = await pair(tx, by.MemberKey, assistantKey);
    if (await open(tx, p)) refuse(`${p.helper.MemberFullName} is already your assistant, or waiting for approval.`, "assistantKey");
    const status = appointedBy === "Agent" ? "Active" : "Requested";
    await tx.insert(assistant).values({ AgentKey: p.agent.MemberKey, AssistantMemberKey: p.helper.MemberKey, BrokerageKey: p.brokerageKey, Status: status, StartTimestamp: status === "Active" ? new Date() : null });
    await record(tx, by, p.agent, p.helper, status === "Active" ? "Assistant Appointed" : "Assistant Requested", null);
    return status;
  });
}

/** MLS staff who manage members appoint an assistant to an agent, with a reason, whatever the setting. A request already waiting is the one approved. */
export async function appointAssistant(actor: Member | null, agentKey: unknown, assistantKey: unknown, reason: unknown): Promise<void> {
  if (!can(actor, "members")) throw notFound();
  const why = checkedReason(reason);
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await acting(tx, actor);
    if (!can(by, "members")) throw notFound();
    const p = await pair(tx, agentKey, assistantKey);
    const waiting = await open(tx, p);
    if (waiting?.Status === "Active") refuse(`${p.helper.MemberFullName} is already ${p.agent.MemberFullName}'s assistant.`, "assistantKey");
    if (waiting) await tx.update(assistant).set({ Status: "Active", StartTimestamp: new Date(), BrokerageKey: p.brokerageKey }).where(eq(assistant.AssistantKey, waiting.AssistantKey));
    else await tx.insert(assistant).values({ AgentKey: p.agent.MemberKey, AssistantMemberKey: p.helper.MemberKey, BrokerageKey: p.brokerageKey, Status: "Active", StartTimestamp: new Date() });
    await record(tx, by, p.agent, p.helper, "Assistant Appointed", why);
  });
}

/** The appointment, with both people as they are now, for whoever is deciding about it. */
async function found(tx: Tx, assistantKey: unknown) {
  const [row] = isKey(assistantKey) ? await tx.select().from(assistant).where(eq(assistant.AssistantKey, assistantKey)).for("update") : [];
  if (!row) throw notFound();
  const [agent] = await tx.select().from(member).where(eq(member.MemberKey, row.AgentKey));
  const [helper] = await tx.select().from(member).where(eq(member.MemberKey, row.AssistantMemberKey));
  return { row, agent, helper };
}

/**
 * A responsible broker or manager, whose own position reaches the agent's
 * office, approves or declines an assistant the agent has named. Approved, it
 * is checked again as it stands now: both still active and with the brokerage.
 */
export async function decideAssistant(actor: Viewer, assistantKey: unknown, approve: boolean): Promise<void> {
  if (!isActive(actor)) throw notFound();
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await acting(tx, actor);
    const { row, agent, helper } = await found(tx, assistantKey);
    if (!answersFor(await withBrokerage(tx, by), agent, row.BrokerageKey)) throw notFound();
    if (row.Status !== "Requested") throw new ListingError("That request has already been dealt with.");
    if (!approve) {
      await tx.update(assistant).set({ Status: "Declined", EndTimestamp: new Date() }).where(eq(assistant.AssistantKey, row.AssistantKey));
      await record(tx, by, agent, helper, "Assistant Declined", null);
      return;
    }
    // Approved under the policy in force now, not the one it was asked under. An appointment already made stands when
    // the policy changes; a request still waiting does not become one that the MLS no longer lets a broker make.
    if ((await latestAssistantSettings(tx)).appointedBy === "Staff")
      throw new ListingError("At this MLS, assistants are now appointed by MLS staff. This request can be declined, and MLS staff asked to make the appointment.");
    const p = await pair(tx, agent.MemberKey, helper.MemberKey);
    if (p.brokerageKey !== row.BrokerageKey) throw notFound();
    await tx.update(assistant).set({ Status: "Active", StartTimestamp: new Date() }).where(eq(assistant.AssistantKey, row.AssistantKey));
    await record(tx, by, agent, helper, "Assistant Appointed", null);
  });
}

/**
 * Ends an appointment, or withdraws a request: by the agent, by a responsible
 * broker or manager whose position reaches the agent's office, or by MLS staff
 * who manage members. From then the assistant has nothing of that agent's.
 */
export async function endAssistant(actor: Viewer, assistantKey: unknown): Promise<void> {
  if (!isActive(actor)) throw notFound();
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await acting(tx, actor);
    const { row, agent, helper } = await found(tx, assistantKey);
    const may = by.MemberKey === agent.MemberKey || can(by, "members") || answersFor(await withBrokerage(tx, by), agent, row.BrokerageKey);
    if (!may) throw notFound();
    if (row.Status !== "Requested" && row.Status !== "Active") return;
    await close(tx, by, row, agent, helper, null);
  });
}

async function close(tx: Tx, by: Member, row: typeof assistant.$inferSelect, agent: Member, helper: Member, why: string | null): Promise<void> {
  const was = row.Status;
  await tx.update(assistant).set({ Status: was === "Active" ? "Ended" : "Declined", EndTimestamp: new Date() }).where(eq(assistant.AssistantKey, row.AssistantKey));
  await record(tx, by, agent, helper, was === "Active" ? "Assistant Ended" : "Assistant Declined", why);
}

/**
 * Ends every appointment a member is part of, as agent or as assistant, inside
 * a change already under way: they are being suspended, leaving the brokerage,
 * or becoming a kind of member who cannot be part of one. `only` narrows it to
 * those where they are the agent assisted. Each ending is on both records.
 */
export async function endAssistantsInvolving(tx: Tx, by: Member, memberKey: string, why: string, only?: "as agent"): Promise<number> {
  const rows = await tx
    .select()
    .from(assistant)
    .where(and(inArray(assistant.Status, ["Requested", "Active"]), only ? eq(assistant.AgentKey, memberKey) : or(eq(assistant.AgentKey, memberKey), eq(assistant.AssistantMemberKey, memberKey))))
    .orderBy(asc(assistant.AssistantKey))
    .for("update");
  for (const row of rows) {
    const [agent] = await tx.select().from(member).where(eq(member.MemberKey, row.AgentKey));
    const [helper] = await tx.select().from(member).where(eq(member.MemberKey, row.AssistantMemberKey));
    await close(tx, by, row, agent, helper, why);
  }
  return rows.length;
}

/** Ends every appointment that anyone in an office is part of: the office is going to another brokerage. */
export async function endAssistantsOfOffice(tx: Tx, by: Member, officeKey: string, why: string): Promise<void> {
  const people = await tx.select({ MemberKey: member.MemberKey }).from(member).where(eq(member.OfficeKey, officeKey));
  for (const p of people) await endAssistantsInvolving(tx, by, p.MemberKey, why);
}

// ---- What each person is shown ----

export type Appointment = { AssistantKey: string; Status: "Requested" | "Active"; agentKey: string; agent: string; assistantKey: string; assistant: string; since: Date };

const agentOf = alias(member, "agentOf");
const helperOf = alias(member, "helperOf");
const openOnes = () =>
  db
    .select({ row: assistant, agent: agentOf, helper: helperOf })
    .from(assistant)
    .innerJoin(agentOf, eq(agentOf.MemberKey, assistant.AgentKey))
    .innerJoin(helperOf, eq(helperOf.MemberKey, assistant.AssistantMemberKey));
const shown = (r: { row: typeof assistant.$inferSelect; agent: Member; helper: Member }): Appointment => ({
  AssistantKey: r.row.AssistantKey, Status: r.row.Status as "Requested" | "Active", agentKey: r.agent.MemberKey, agent: named(r.agent), assistantKey: r.helper.MemberKey, assistant: named(r.helper),
  since: r.row.StartTimestamp ?? r.row.RequestedTimestamp,
});
const isOpen = inArray(assistant.Status, ["Requested", "Active"]);

/**
 * What a member is shown of assistants: their own, if they are an agent; the
 * agents they assist; and, for a responsible broker or manager, the
 * appointments and requests of the agents their position reaches. Null for
 * MLS staff and anyone signed out: staff see appointments on a member's page.
 */
export async function assistantsFor(viewer: Viewer) {
  const who = await withBrokerage(db, viewer);
  if (!isActive(who) || who.OsmlsRole === "staff") return null;
  const mine = who.OsmlsRole === "agent" ? (await openOnes().where(and(isOpen, eq(assistant.AgentKey, who.MemberKey))).orderBy(asc(helperOf.MemberLastName))).map(shown) : [];
  const assisting = (await openOnes().where(and(eq(assistant.Status, "Active"), eq(assistant.AssistantMemberKey, who.MemberKey))).orderBy(asc(agentOf.MemberLastName))).map(shown);
  const brokerage = who.OsmlsBrokerageKey;
  const inReach = brokerage
    ? (await openOnes().where(and(isOpen, eq(assistant.BrokerageKey, brokerage))).orderBy(asc(agentOf.MemberLastName)))
        .filter((r) => r.agent.MemberKey !== who.MemberKey && answersFor(who, r.agent, brokerage))
        .map(shown)
    : [];
  // Who an agent may name: active agents and brokerage staff of their own brokerage, other than themself and those already named.
  const candidates =
    who.OsmlsRole === "agent" && brokerage
      ? (
          await db
            .select({ MemberKey: member.MemberKey, MemberFullName: member.MemberFullName, MemberMlsId: member.MemberMlsId, OsmlsRole: member.OsmlsRole })
            .from(member)
            .innerJoin(office, eq(office.OfficeKey, member.OfficeKey))
            .where(and(eq(office.OsmlsBrokerageKey, brokerage), eq(member.MemberStatus, "Active"), inArray(member.OsmlsRole, ["agent", "brokerage"])))
            .orderBy(asc(member.MemberLastName), asc(member.MemberFirstName))
        ).filter((c) => c.MemberKey !== who.MemberKey && !mine.some((m) => m.assistantKey === c.MemberKey))
      : [];
  // The listings an assistant has: those the agents they assist are the listing agent of, in this brokerage, still open.
  const agents = assisting.map((a) => a.agentKey);
  const theirListings =
    agents.length > 0 && brokerage
      ? await db
          .select({ ListingKey: property.ListingKey, ListingId: property.ListingId, UnparsedAddress: property.UnparsedAddress, StandardStatus: property.StandardStatus, agentKey: property.ListAgentKey })
          .from(property)
          .where(and(inArray(property.ListAgentKey, agents), eq(property.OsmlsBrokerageKey, brokerage), inArray(property.StandardStatus, STANDARD_STATUSES.filter((s) => !isTerminal(s)))))
          .orderBy(asc(property.ListingId))
          .limit(500)
      : [];
  return { mine, assisting, theirListings, inReach, candidates, appointedBy: (await latestAssistantSettings()).appointedBy, isAgent: who.OsmlsRole === "agent" };
}

/** The open appointments a member is part of, for MLS staff who manage members, on that member's page. */
export async function assistantsOfMember(actor: Member | null, memberKey: string): Promise<Appointment[] | null> {
  if (!can(actor, "members")) return null;
  return (await openOnes().where(and(isOpen, or(eq(assistant.AgentKey, memberKey), eq(assistant.AssistantMemberKey, memberKey)))).orderBy(asc(assistant.RequestedTimestamp))).map(shown);
}

/** The member a member ID names, for MLS staff naming an assistant. Nothing is said to anyone else. */
export async function memberKeyById(actor: Member | null, memberId: unknown): Promise<string> {
  if (!can(actor, "members")) throw notFound();
  const id = typeof memberId === "string" ? memberId.trim() : "";
  const [row] = id ? await db.select({ MemberKey: member.MemberKey }).from(member).where(eq(member.MemberMlsId, id)) : [];
  if (!row) return refuse(id ? `There is no member with the ID ${id}.` : "Enter the assistant's member ID.", "assistantId");
  return row.MemberKey;
}
