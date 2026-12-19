import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import { office, position } from "../db/schema";
import type { HeldNow } from "./access";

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

type Loadable = { MemberKey: string; OfficeKey: string | null; OsmlsBrokerageKey?: string | null; OsmlsPositions?: readonly HeldNow[] };
type Loaded<V> = V & { OsmlsBrokerageKey: string | null; OsmlsPositions: readonly HeldNow[] };

/**
 * A viewer with their brokerage and the positions they hold, read now if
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
  };
}
