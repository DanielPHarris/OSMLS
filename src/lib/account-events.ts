import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { db, type Tx } from "../db";
import { accountEvent, accountSecurity, member, twoFactor, user, type Member } from "../db/schema";
import { can, capabilityOver } from "./access";
import { ACCOUNT_EVENTS_KEPT_DAYS } from "./rules/local";

/*
 * The record of what has happened to an account. Written wherever a password is tried or
 * changed, and wherever staff act on an account's security.
 *
 * Only for addresses that are accounts: a try at an address nobody signs in with is counted
 * for the guess limit and recorded nowhere, so the record holds nobody's mistyped address.
 */

export const SIGN_IN_EVENTS = ["Signed in", "Sign-in refused: wrong password", "Sign-in refused: too many tries", "Sign-in refused: access suspended", "Sign-in refused: account locked down", "Sign-in refused: wrong code", "Sign-in refused: second step locked for a while", "Sign-in refused: second step not set up", "Signed in with a recovery code", "Signed in with a set-up link", "Signed in on a trusted device", "Signed in with face or fingerprint", "Sign-in refused: face or fingerprint not accepted", "Sign-in refused: password alone is not enough"] as const;
export const ACCOUNT_EVENTS = [
  ...SIGN_IN_EVENTS,
  "Second step turned on",
  "Second step turned off",
  "Authenticator replaced",
  "Second step reset by staff",
  "Trusted devices forgotten",
  "Face or fingerprint sign-in set up",
  "Face or fingerprint sign-in removed",
  "Face or fingerprint sign-in removed by staff",
  "Password changed",
  "Password change refused: wrong current password",
  "Password set by link",
  "Account locked down",
] as const;
export type AccountEventKind = (typeof ACCOUNT_EVENTS)[number];

/** Where a request came from, as far as the installation can tell. */
export type Source = { ip?: string | null; userAgent?: string | null };

export const recordAccountEvent = (on: Tx | typeof db, event: { userId: string; kind: AccountEventKind; from?: Source; by?: Pick<Member, "MemberKey"> }) =>
  on.insert(accountEvent).values({
    UserId: event.userId,
    Kind: event.kind,
    IpAddress: event.from?.ip?.slice(0, 64) || null,
    UserAgent: event.from?.userAgent?.slice(0, 300) || null,
    ByMemberKey: event.by?.MemberKey ?? null,
  });

export type AccountEventRow = { EventKey: number; Kind: string; At: Date; IpAddress: string | null; UserAgent: string | null; ByName: string | null };

/**
 * An account's record, newest first, for staff who may act on that account: managing a staff
 * account takes "Manage staff", as everything else about one does. Null for anyone else.
 */
export async function getAccountEvents(actor: Member | null, target: Pick<Member, "OsmlsRole" | "OsmlsUserId">, limit = 100): Promise<AccountEventRow[] | null> {
  if (!can(actor, capabilityOver(target))) return null;
  return db
    .select({ EventKey: accountEvent.EventKey, Kind: accountEvent.Kind, At: accountEvent.At, IpAddress: accountEvent.IpAddress, UserAgent: accountEvent.UserAgent, ByName: member.MemberFullName })
    .from(accountEvent)
    .leftJoin(member, eq(member.MemberKey, accountEvent.ByMemberKey))
    .where(eq(accountEvent.UserId, target.OsmlsUserId))
    .orderBy(desc(accountEvent.EventKey))
    .limit(limit);
}

/** Whether staff have locked this account down, and it has not yet been let back in. */
export async function isLockedDown(userId: string): Promise<boolean> {
  const [row] = await db.select({ locked: accountSecurity.LockedDown }).from(accountSecurity).where(eq(accountSecurity.UserId, userId));
  return row?.locked === true;
}

/** How an account stands for a second step: on and working, reset by staff and waiting to be set up again, or off. */
export async function secondStepOf(userId: string): Promise<"on" | "waiting" | "off"> {
  const [row] = await db
    .select({ marked: user.twoFactorEnabled, proved: twoFactor.verified, pending: accountSecurity.SecondStepSetupPending })
    .from(user)
    .leftJoin(twoFactor, eq(twoFactor.userId, user.id))
    .leftJoin(accountSecurity, eq(accountSecurity.UserId, user.id))
    .where(eq(user.id, userId));
  if (row?.pending) return "waiting";
  if (row?.marked) return row.proved ? "on" : "waiting";
  return "off";
}

/** A member's own recent sign-ins and refusals, newest first, so that they can spot one that was not theirs. */
export const ownRecentSignIns = (userId: string, limit = 10) =>
  db
    .select({ EventKey: accountEvent.EventKey, Kind: accountEvent.Kind, At: accountEvent.At, IpAddress: accountEvent.IpAddress, UserAgent: accountEvent.UserAgent })
    .from(accountEvent)
    .where(and(eq(accountEvent.UserId, userId), inArray(accountEvent.Kind, [...SIGN_IN_EVENTS])))
    .orderBy(desc(accountEvent.EventKey))
    .limit(limit);

/** Removes what is older than it is kept for. Run by the scheduled command. */
export async function cleanUpAccountEvents(now = new Date()): Promise<{ deleted: number }> {
  const before = new Date(now.getTime() - ACCOUNT_EVENTS_KEPT_DAYS * 24 * 60 * 60 * 1000);
  const gone = await db.delete(accountEvent).where(lt(accountEvent.At, before)).returning({ key: accountEvent.EventKey });
  return { deleted: gone.length };
}

/** A browser, said shortly: what it is and what it runs on, where the usual words are there to be found. */
export function browserInBrief(userAgent: string | null): string {
  if (!userAgent) return "Not reported";
  const browser = /Edg\//.test(userAgent) ? "Edge" : /Firefox\//.test(userAgent) ? "Firefox" : /Chrome\//.test(userAgent) ? "Chrome" : /Safari\//.test(userAgent) ? "Safari" : null;
  const system = /iPhone|iPad/.test(userAgent) ? "iPhone or iPad" : /Android/.test(userAgent) ? "Android" : /Mac OS X/.test(userAgent) ? "Mac" : /Windows/.test(userAgent) ? "Windows" : /Linux/.test(userAgent) ? "Linux" : null;
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? userAgent.slice(0, 60));
}
