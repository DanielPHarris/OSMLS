import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import { assistant, member, office, position } from "../db/schema";
import type { AssistsNow, HeldNow } from "./access";

type Reader = Pick<typeof db, "select">;

/*
 * Which brokerage a member belongs to: the brokerage of the office they are in.
 * A brokerage is a record of its own (schema.ts, OsmlsBrokerage), and a listing
 * names the one that holds it, so "is this member with the brokerage that
 * holds this listing" is a comparison of two keys (access.ts).
 */

/**
 * The brokerage an office belongs to, or null for no office.
 *
 * Inside a write, pass the transaction and `lock`: the office's row is then
 * held shared until the write ends, so an office being moved to another
 * brokerage either finished first, and is seen here, or waits.
 */
export async function brokerageKeyOf(reader: Reader, officeKey: string | null, lock = false): Promise<string | null> {
  if (!officeKey) return null;
  const rows = reader.select({ OsmlsBrokerageKey: office.OsmlsBrokerageKey }).from(office).where(eq(office.OfficeKey, officeKey));
  return (await (lock ? rows.for("share") : rows))[0]?.OsmlsBrokerageKey ?? null;
}

/**
 * The positions a member holds now. Inside a write, pass the transaction and
 * `lock`: each is then held shared until the write ends, so a position being
 * ended either finished first, and is not here, or waits.
 */
export async function positionsOf(reader: Reader, memberKey: string, lock = false): Promise<HeldNow[]> {
  const rows = reader
    .select({ Position: position.Position, BrokerageKey: position.BrokerageKey, OfficeKey: position.OfficeKey })
    .from(position)
    .where(and(eq(position.MemberKey, memberKey), isNull(position.EndTimestamp)));
  return lock ? rows.for("share") : rows;
}

/**
 * The agents a member assists now, each with whether that agent can act as a
 * listing agent in the brokerage the appointment is in. Inside a write, pass
 * the transaction and `lock`: each appointment, and each of those agents, is
 * then held shared until the write ends, so an appointment being ended, or an
 * agent being suspended or moved, either finished first, and is seen here, or
 * waits.
 */
export async function assistsOf(reader: Reader, memberKey: string, lock = false): Promise<AssistsNow[]> {
  const held = reader
    .select({ AgentKey: assistant.AgentKey, BrokerageKey: assistant.BrokerageKey })
    .from(assistant)
    .where(and(eq(assistant.AssistantMemberKey, memberKey), eq(assistant.Status, "Active")))
    .orderBy(asc(assistant.AgentKey));
  const out: AssistsNow[] = [];
  for (const a of await (lock ? held.for("share") : held)) {
    const agents = reader.select({ MemberMlsId: member.MemberMlsId, MemberStatus: member.MemberStatus, OsmlsRole: member.OsmlsRole, OfficeKey: member.OfficeKey }).from(member).where(eq(member.MemberKey, a.AgentKey));
    const [agent] = await (lock ? agents.for("share") : agents);
    const agentCanAct = agent != null && agent.MemberStatus === "Active" && agent.OsmlsRole === "agent" && (await brokerageKeyOf(reader, agent.OfficeKey, lock)) === a.BrokerageKey;
    if (agent) out.push({ ...a, AgentMlsId: agent.MemberMlsId, agentCanAct });
  }
  return out;
}

type Loadable = { MemberKey: string; OfficeKey: string | null; OsmlsBrokerageKey?: string | null; OsmlsPositions?: readonly HeldNow[]; OsmlsAssists?: readonly AssistsNow[] };
type Loaded<V> = V & { OsmlsBrokerageKey: string | null; OsmlsPositions: readonly HeldNow[]; OsmlsAssists: readonly AssistsNow[] };

/**
 * A viewer with their brokerage, the positions they hold and the agents they assist, read now if
 * whoever loaded them did not. The rules in access.ts allow nothing that
 * depends on either to a viewer for whom it is not known, so every reading
 * that applies them begins here.
 */
export async function withBrokerage<V extends Loadable>(reader: Reader, viewer: V): Promise<Loaded<V>>;
export async function withBrokerage(reader: Reader, viewer: null): Promise<null>;
export async function withBrokerage<V extends Loadable>(reader: Reader, viewer: V | null): Promise<Loaded<V> | null>;
export async function withBrokerage<V extends Loadable>(reader: Reader, viewer: V | null) {
  if (!viewer) return null;
  return {
    ...viewer,
    OsmlsBrokerageKey: viewer.OsmlsBrokerageKey !== undefined ? viewer.OsmlsBrokerageKey : await brokerageKeyOf(reader, viewer.OfficeKey),
    OsmlsPositions: viewer.OsmlsPositions ?? (await positionsOf(reader, viewer.MemberKey)),
    OsmlsAssists: viewer.OsmlsAssists ?? (await assistsOf(reader, viewer.MemberKey)),
  };
}
