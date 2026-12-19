import { eq } from "drizzle-orm";
import { db } from "../db";
import { office } from "../db/schema";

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
 * A viewer with their brokerage, read now if whoever loaded them did not. The
 * rules in access.ts allow nothing that depends on a brokerage to a viewer
 * whose brokerage is not known, so every reading that applies them begins here.
 */
export async function withBrokerage<V extends { OfficeKey: string | null; OsmlsBrokerageKey?: string | null }>(reader: Reader, viewer: V): Promise<V & { OsmlsBrokerageKey: string | null }>;
export async function withBrokerage(reader: Reader, viewer: null): Promise<null>;
export async function withBrokerage<V extends { OfficeKey: string | null; OsmlsBrokerageKey?: string | null }>(reader: Reader, viewer: V | null): Promise<(V & { OsmlsBrokerageKey: string | null }) | null>;
export async function withBrokerage<V extends { OfficeKey: string | null; OsmlsBrokerageKey?: string | null }>(reader: Reader, viewer: V | null) {
  if (!viewer) return null;
  if (viewer.OsmlsBrokerageKey !== undefined) return viewer as V & { OsmlsBrokerageKey: string | null };
  return { ...viewer, OsmlsBrokerageKey: await brokerageKeyOf(reader, viewer.OfficeKey) };
}
