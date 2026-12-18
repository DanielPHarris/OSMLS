import { eq, or, sql } from "drizzle-orm";
import { db } from "../db";
import { office } from "../db/schema";

type Reader = Pick<typeof db, "select">;

/**
 * The offices of one brokerage: the office given, its main office, and every
 * branch of that main office. A brokerage is one level deep (see offices.ts).
 *
 * Inside a write, pass the transaction and `lock`: the rows are then held
 * shared until the write ends, so an office being moved to another brokerage
 * either finished first, and is seen here, or waits.
 */
export async function brokerageOfficeKeys(reader: Reader, officeKey: string | null, lock = false): Promise<string[]> {
  if (!officeKey) return [];
  const main = sql`coalesce((select "MainOfficeKey" from "Office" where "OfficeKey" = ${officeKey}), ${officeKey}::uuid)`;
  const rows = reader.select({ OfficeKey: office.OfficeKey }).from(office).where(or(eq(office.OfficeKey, main), eq(office.MainOfficeKey, main)));
  return (await (lock ? rows.for("share") : rows)).map((r) => r.OfficeKey);
}
