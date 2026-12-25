import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "../db";
import { accountSecurity, member, type Member } from "../db/schema";
import type { InBrokerage, WithAssisting, WithPositions } from "./access";
import { auth } from "./auth";
import { assistsOf, brokerageKeyOf, positionsOf } from "./brokerage";

type Current = Member & InBrokerage & WithPositions & WithAssisting;

/** Who holds this request's session, and whether they must choose a new password before anything else. */
const signedIn = cache(async (): Promise<{ current: Current; mustChangePassword: boolean } | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const [found] = await db
    .select({ row: member, mustChangePassword: accountSecurity.PasswordChangeRequired, lockedDown: accountSecurity.LockedDown })
    .from(member)
    .leftJoin(accountSecurity, eq(accountSecurity.UserId, member.OsmlsUserId))
    .where(eq(member.OsmlsUserId, session.user.id));
  const row = found?.row;
  // An inactive member keeps their record but loses access.
  if (!row || row.MemberStatus !== "Active") return null;
  // An account staff have locked down is nobody, whatever session it holds. Locking it down ends its sessions;
  // this is asked on every request all the same, so that one begun at that moment, or made since by any route,
  // opens nothing.
  if (found.lockedDown === true) return null;
  const current = await withBrokerage(row);
  return { current, mustChangePassword: found.mustChangePassword === true };
});

/**
 * The signed-in, active member for this request, or null. Someone who must choose a new password
 * is nobody here, so every page and action refuses them alike; only the page for choosing one
 * asks who they are, with getMemberChoosingPassword.
 */
export const getCurrentMember = cache(async (): Promise<Current | null> => {
  const who = await signedIn();
  return who && !who.mustChangePassword ? who.current : null;
});

/** For the account page alone: the member, even one who must choose a new password, and whether they must. */
export async function getMemberChoosingPassword(): Promise<{ current: Current; mustChangePassword: boolean }> {
  const who = await signedIn();
  if (!who) redirect("/sign-in");
  return who;
}

async function withBrokerage(row: Member): Promise<Current> {
  return { ...row, OsmlsBrokerageKey: await brokerageKeyOf(db, row.OfficeKey), OsmlsPositions: await positionsOf(db, row.MemberKey), OsmlsAssists: await assistsOf(db, row.MemberKey) };
}

export async function requireMember(): Promise<Current> {
  const who = await signedIn();
  if (who?.mustChangePassword) redirect("/account");
  if (!who) redirect("/sign-in");
  return who.current;
}
