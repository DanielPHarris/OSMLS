import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db";
import { brokerage, member, office, position, type Member } from "../db/schema";
import { can } from "./access";
import { ListingError } from "./listings";
import { MAY_HOLD, POSITIONS, type Position } from "./lookups";
import { actingStaff, checkedReason, recordChanges, takeAuthorityTurn } from "./members";

/*
 * Positions in a brokerage: who is put into one, and taken out.
 *
 * A position is something a person holds. It is not a kind of account, and a
 * person's account and record do not change when their position does. So a
 * brokerage replaces its responsible broker by ending one position and
 * starting another: no listing, member or permission is touched, and what the
 * last one did stays recorded as theirs.
 *
 * Only MLS staff who manage offices give and end positions. What a position
 * allows over a listing is decided in access.ts (authorityOver), from the
 * positions a member holds as loaded with them (brokerage.ts). OSMLS never
 * works out for itself who a responsible broker is. Until
 * staff put someone in the position there is none, and nothing depends on
 * there being one.
 */

const notFound = () => new ListingError("Not found.");
const isKey = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const refuse = (message: string, field: string): never => {
  throw new ListingError(message, { [field]: message });
};

/** A position as it is written into history and shown: "Responsible Broker, Lakeside" or "Manager, the whole of Harborview". */
export const positionText = (held: string, officeName: string | null, brokerageName: string) => `${held}, ${officeName ?? `the whole of ${brokerageName}`}`;

const record = (tx: Tx, by: Member, target: Pick<Member, "MemberKey" | "MemberMlsId">, type: "Position Given" | "Position Ended", text: string, reason: string) =>
  recordChanges(tx, by, "Member", { key: target.MemberKey, id: target.MemberMlsId }, [
    { field: "OsmlsPosition", previous: type === "Position Ended" ? text : null, next: type === "Position Given" ? text : null, type, reason },
  ]);

/** Who is leaving the brokerage in the change under way, and so is not counted among the agents it will still have. */
type Leaving = { member?: string; office?: string };

/**
 * How many active agents a brokerage will have, leaving out whoever is going in
 * the change under way. A brokerage with any is not left without a responsible
 * broker for the whole.
 */
async function activeAgentsOf(tx: Tx, brokerageKey: string, leaving: Leaving = {}): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(member)
    .innerJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(
      and(
        eq(office.OsmlsBrokerageKey, brokerageKey),
        eq(member.OsmlsRole, "agent"),
        eq(member.MemberStatus, "Active"),
        leaving.member ? sql`${member.MemberKey} <> ${leaving.member}` : undefined,
        leaving.office ? sql`${member.OfficeKey} <> ${leaving.office}` : undefined,
      ),
    );
  return row.n;
}

/**
 * Puts a member into a position, for one office or for the whole of its
 * brokerage, with a reason. Putting someone in as responsible broker where
 * there is one already replaces them in the same act, so that the office or
 * brokerage is never without one in between.
 */
export async function givePosition(actor: Member | null, input: { memberKey?: unknown; position?: unknown; officeKey?: unknown; whole?: unknown }, reason: unknown): Promise<void> {
  if (!can(actor, "offices") || !isKey(input.officeKey)) throw notFound();
  const officeKey = input.officeKey;
  if (!(POSITIONS as readonly unknown[]).includes(input.position)) refuse("Choose a position.", "position");
  const held = input.position as Position;
  const why = checkedReason(reason);
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "offices");
    const [at] = await tx.select({ office, brokerage }).from(office).innerJoin(brokerage, eq(brokerage.BrokerageKey, office.OsmlsBrokerageKey)).where(eq(office.OfficeKey, officeKey));
    if (!at) throw notFound();
    const whole = input.whole === true;
    const [target] = isKey(input.memberKey) ? await tx.select().from(member).where(eq(member.MemberKey, input.memberKey)).for("update") : [];
    if (!target) return refuse("Choose a member from the list.", "memberKey");
    if (target.MemberStatus !== "Active") refuse(`${target.MemberFullName} is suspended. Reinstate them first.`, "memberKey");
    if (!MAY_HOLD[held].includes(target.OsmlsRole)) {
      refuse(held === "Administrator" ? `${target.MemberFullName} is MLS staff, and cannot hold a position in a brokerage.` : `Only an agent can be ${held === "Manager" ? "a manager" : "responsible broker"}. ${target.MemberFullName} is not one.`, "memberKey");
    }
    const [theirs] = target.OfficeKey ? await tx.select().from(office).where(eq(office.OfficeKey, target.OfficeKey)) : [];
    if (!theirs || theirs.OsmlsBrokerageKey !== at.brokerage.BrokerageKey) refuse(`${target.MemberFullName} is not with ${at.brokerage.BrokerageName}.`, "memberKey");
    const slot = whole ? and(eq(position.BrokerageKey, at.brokerage.BrokerageKey), isNull(position.OfficeKey)) : eq(position.OfficeKey, at.office.OfficeKey);
    const active = await tx.select().from(position).where(and(slot, eq(position.Position, held), isNull(position.EndTimestamp))).for("update");
    if (active.some((p) => p.MemberKey === target.MemberKey)) return;
    const text = positionText(held, whole ? null : at.office.OfficeName, at.brokerage.BrokerageName);
    const now = new Date();
    if (held === "Responsible Broker") {
      // One at a time. The one there now is replaced, and the record of each says so.
      for (const was of active) {
        const [them] = await tx.select().from(member).where(eq(member.MemberKey, was.MemberKey));
        await tx.update(position).set({ EndTimestamp: now }).where(eq(position.PositionKey, was.PositionKey));
        await record(tx, by, them, "Position Ended", text, `Replaced by ${target.MemberFullName}. ${why}`);
      }
    }
    await tx.insert(position).values({ MemberKey: target.MemberKey, Position: held, BrokerageKey: at.brokerage.BrokerageKey, OfficeKey: whole ? null : at.office.OfficeKey, StartTimestamp: now });
    await record(tx, by, target, "Position Given", text, why);
  });
}

/**
 * Ends a position, with a reason. The responsible broker for the whole of a
 * brokerage that has agents is not ended this way: their replacement is put
 * in, which ends theirs, so that the brokerage is never without one.
 */
export async function endPosition(actor: Member | null, positionKey: unknown, reason: unknown): Promise<void> {
  if (!can(actor, "offices") || !isKey(positionKey)) throw notFound();
  const why = checkedReason(reason);
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "offices");
    const [held] = await tx.select().from(position).where(eq(position.PositionKey, positionKey)).for("update");
    if (!held) throw notFound();
    if (held.EndTimestamp) return;
    await endOne(tx, by, held, why);
  });
}

async function endOne(tx: Tx, by: Member, held: typeof position.$inferSelect, why: string, leaving?: Leaving): Promise<void> {
  const [firm] = await tx.select().from(brokerage).where(eq(brokerage.BrokerageKey, held.BrokerageKey));
  const [at] = held.OfficeKey ? await tx.select().from(office).where(eq(office.OfficeKey, held.OfficeKey)) : [];
  const [them] = await tx.select().from(member).where(eq(member.MemberKey, held.MemberKey));
  if (held.Position === "Responsible Broker" && held.OfficeKey == null && (await activeAgentsOf(tx, held.BrokerageKey, leaving)) > 0) {
    throw new ListingError(
      leaving
        ? `${them.MemberFullName} is the responsible broker for the whole of ${firm.BrokerageName}, which has agents. Put someone else into that position first.`
        : `${them.MemberFullName} is the responsible broker for the whole of ${firm.BrokerageName}, which has agents. Put their replacement into the position instead: that ends this one.`,
    );
  }
  await tx.update(position).set({ EndTimestamp: new Date() }).where(eq(position.PositionKey, held.PositionKey));
  await record(tx, by, them, "Position Ended", positionText(held.Position, at?.OfficeName ?? null, firm.BrokerageName), why);
}

/**
 * Ends the positions a member can no longer hold, inside a change that is
 * already under way: they are leaving a brokerage, or becoming a kind of member
 * that may not hold them. `keep` says which of their positions stay.
 */
export async function endPositionsNoLongerHeld(tx: Tx, by: Member, memberKey: string, why: string, keep: (held: typeof position.$inferSelect) => boolean = () => false): Promise<number> {
  const active = await tx.select().from(position).where(and(eq(position.MemberKey, memberKey), isNull(position.EndTimestamp))).for("update");
  const ending = active.filter((p) => !keep(p));
  for (const held of ending) await endOne(tx, by, held, why, { member: memberKey });
  return ending.length;
}

/** Which positions a member of this kind may go on holding. */
export const mayStillHold = (role: string) => (held: { Position: string }) => (MAY_HOLD[held.Position as Position] ?? []).includes(role);

/**
 * Ends every position tied to an office that is leaving its brokerage: those
 * held for that office, and any its own people hold elsewhere in the brokerage
 * they are leaving with it.
 */
export async function endPositionsOfOfficeLeaving(tx: Tx, by: Member, officeKey: string, brokerageKey: string, why: string): Promise<number> {
  const people = (await tx.select({ MemberKey: member.MemberKey }).from(member).where(eq(member.OfficeKey, officeKey))).map((m) => m.MemberKey);
  const active = await tx
    .select()
    .from(position)
    .where(and(eq(position.BrokerageKey, brokerageKey), isNull(position.EndTimestamp), or(eq(position.OfficeKey, officeKey), people.length > 0 ? inArray(position.MemberKey, people) : sql`false`)))
    .for("update");
  for (const held of active) await endOne(tx, by, held, why, { office: officeKey });
  return active.length;
}

export type HeldPosition = {
  PositionKey: string;
  Position: Position;
  MemberKey: string;
  memberName: string;
  memberId: string;
  /** Null where it is held for the whole brokerage. */
  OfficeKey: string | null;
  since: Date;
  /** False while its holder is suspended: the position is theirs still, and counts for nothing until they are reinstated. */
  inEffect: boolean;
};

/** The positions that bear on an office: those held for it, and those held for the whole of its brokerage. */
export async function positionsBearingOn(reader: Pick<typeof db, "select">, officeKey: string): Promise<HeldPosition[]> {
  const [at] = await reader.select().from(office).where(eq(office.OfficeKey, officeKey));
  if (!at) return [];
  const rows = await reader
    .select({ held: position, who: member })
    .from(position)
    .innerJoin(member, eq(member.MemberKey, position.MemberKey))
    .where(and(isNull(position.EndTimestamp), or(eq(position.OfficeKey, officeKey), and(eq(position.BrokerageKey, at.OsmlsBrokerageKey), isNull(position.OfficeKey)))))
    .orderBy(asc(position.StartTimestamp));
  const order = (p: string) => POSITIONS.indexOf(p as Position);
  return rows
    .map(({ held, who }) => ({
      PositionKey: held.PositionKey,
      Position: held.Position as Position,
      MemberKey: who.MemberKey,
      memberName: who.MemberFullName,
      memberId: who.MemberMlsId,
      OfficeKey: held.OfficeKey,
      since: held.StartTimestamp,
      inEffect: who.MemberStatus === "Active" && mayStillHold(who.OsmlsRole)(held),
    }))
    .sort((a, b) => order(a.Position) - order(b.Position) || Number(a.OfficeKey == null) - Number(b.OfficeKey == null));
}

/**
 * Who answers for an office: its own responsible broker, or failing that the
 * responsible broker for the whole of its brokerage. Null where staff have put
 * nobody in either, or the one there is suspended.
 */
export async function responsibleBrokerFor(reader: Pick<typeof db, "select">, officeKey: string): Promise<HeldPosition | null> {
  const brokers = (await positionsBearingOn(reader, officeKey)).filter((p) => p.Position === "Responsible Broker" && p.inEffect);
  return brokers.find((p) => p.OfficeKey != null) ?? brokers[0] ?? null;
}

/** Who may be put into a position from an office's page: active agents and brokerage staff of its brokerage. */
export async function candidatesFor(reader: Pick<typeof db, "select">, officeKey: string) {
  const [at] = await reader.select().from(office).where(eq(office.OfficeKey, officeKey));
  if (!at) return [];
  return reader
    .select({ MemberKey: member.MemberKey, MemberFullName: member.MemberFullName, MemberMlsId: member.MemberMlsId, OsmlsRole: member.OsmlsRole, officeName: office.OfficeName })
    .from(member)
    .innerJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(and(eq(office.OsmlsBrokerageKey, at.OsmlsBrokerageKey), eq(member.MemberStatus, "Active"), inArray(member.OsmlsRole, ["agent", "brokerage"])))
    .orderBy(asc(member.MemberLastName), asc(member.MemberFirstName));
}

/**
 * Who answers for a listing: the responsible broker of the office it is
 * serviced from, or failing that of the brokerage that holds it. Only a
 * position in the brokerage that holds the listing counts, so an office that
 * has gone to another brokerage brings nobody with it. Null where there is
 * none, or the one there is suspended or has left.
 */
export async function responsibleBrokerOfListing(reader: Pick<typeof db, "select">, listing: { ListOfficeKey: string; OsmlsBrokerageKey: string }): Promise<{ MemberKey: string; name: string; email: string } | null> {
  const rows = await reader
    .select({ MemberKey: member.MemberKey, name: member.MemberFullName, email: member.MemberEmail, forOffice: position.OfficeKey })
    .from(position)
    .innerJoin(member, eq(member.MemberKey, position.MemberKey))
    .innerJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(
      and(
        eq(position.Position, "Responsible Broker"),
        isNull(position.EndTimestamp),
        eq(position.BrokerageKey, listing.OsmlsBrokerageKey),
        or(isNull(position.OfficeKey), eq(position.OfficeKey, listing.ListOfficeKey)),
        eq(member.MemberStatus, "Active"),
        eq(member.OsmlsRole, "agent"),
        eq(office.OsmlsBrokerageKey, listing.OsmlsBrokerageKey),
      ),
    );
  return rows.find((r) => r.forOffice != null) ?? rows[0] ?? null;
}

/** Ends every position held for one office: the office is closing. Positions held for the whole brokerage are untouched. */
export async function endPositionsForOffice(tx: Tx, by: Member, officeKey: string, why: string): Promise<number> {
  const active = await tx.select().from(position).where(and(eq(position.OfficeKey, officeKey), isNull(position.EndTimestamp))).for("update");
  for (const held of active) await endOne(tx, by, held, why);
  return active.length;
}
