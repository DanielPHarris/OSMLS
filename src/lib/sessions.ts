import { sql } from "drizzle-orm";
import { db } from "../db";
import { session } from "../db/schema";

/*
 * Signing everyone out at once, for the person who runs the installation
 * (scripts/end-sessions.ts). It is for the day an installation changes hands,
 * and for a backup that has just been restored: a backup is of the whole
 * database, and that includes who was signed in when it was made
 * (docs/handoff.md). It needs the database and nothing else, so it works before
 * the application is started.
 *
 * It ends sessions and does nothing more. Nobody's password, second step at
 * sign-in or face or fingerprint sign-in is touched: those are changed one
 * account at a time, by the member or by staff (src/lib/members.ts).
 */

/** How many sessions are open: how many times anyone is signed in, over all their browsers and devices. */
export async function openSessions(): Promise<number> {
  return (await db.select({ n: sql<number>`count(*)::int` }).from(session))[0].n;
}

/** Ends every session, and says how many there were. Everyone is signed out everywhere, and signs in again. */
export async function endEverySession(): Promise<number> {
  return (await db.delete(session).returning({ id: session.id })).length;
}
