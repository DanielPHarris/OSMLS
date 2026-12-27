import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "../db";
import { accountSecurity, member, passkey, twoFactor, user, type Member } from "../db/schema";
import type { InBrokerage, WithAssisting, WithPositions } from "./access";
import { auth } from "./auth";
import { assistsOf, brokerageKeyOf, positionsOf } from "./brokerage";
import { latestSignInSettings, secondStepAskedOf } from "./sign-in-settings";

type Current = Member & InBrokerage & WithPositions & WithAssisting;

type SignedIn = {
  current: Current;
  /** Their password no longer meets the rules: only the page for choosing another is open to them. */
  mustChangePassword: boolean;
  /** They must set up a second step before anything else: only the page for that is open to them. */
  mustSetUpSecondStep: boolean;
  /** They have an authenticator, proved and working. */
  hasSecondStep: boolean;
  /** They have a passkey: face, fingerprint or device PIN sign-in, which is a second step in itself. */
  hasPasskey: boolean;
};

/** Who holds this request's session, and what they must do before anything else. */
const signedIn = cache(async (): Promise<SignedIn | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const [found] = await db
    .select({
      row: member,
      mustChangePassword: accountSecurity.PasswordChangeRequired,
      lockedDown: accountSecurity.LockedDown,
      setUpPending: accountSecurity.SecondStepSetupPending,
      marked: user.twoFactorEnabled,
      proved: twoFactor.verified,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.OsmlsUserId))
    .leftJoin(accountSecurity, eq(accountSecurity.UserId, member.OsmlsUserId))
    .leftJoin(twoFactor, eq(twoFactor.userId, member.OsmlsUserId))
    .where(eq(member.OsmlsUserId, session.user.id));
  const row = found?.row;
  // An inactive member keeps their record but loses access.
  if (!row || row.MemberStatus !== "Active") return null;
  // An account staff have locked down is nobody, whatever session it holds. Locking it down ends its sessions;
  // this is asked on every request all the same, so that one begun at that moment, or made since by any route,
  // opens nothing.
  if (found.lockedDown === true) return null;
  const current = await withBrokerage(row);
  const hasSecondStep = found.marked === true && found.proved === true;
  const [held] = await db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, session.user.id)).limit(1);
  const hasPasskey = held !== undefined;
  // Three ways to owe one: staff reset theirs and they came in by the link; they began replacing theirs and have
  // not proved the new one; or this MLS asks one of them and they have none. A passkey is one: whoever has it does
  // not owe an authenticator as well.
  const mustSetUpSecondStep =
    found.setUpPending === true || (found.marked === true && !hasSecondStep) || (!hasSecondStep && !hasPasskey && secondStepAskedOf(row, await latestSignInSettings()));
  return { current, mustChangePassword: found.mustChangePassword === true, mustSetUpSecondStep, hasSecondStep, hasPasskey };
});

/**
 * The signed-in, active member for this request, or null. Someone who must choose a new password
 * is nobody here, so every page and action refuses them alike; only the page for choosing one
 * asks who they are, with getMemberChoosingPassword.
 */
export const getCurrentMember = cache(async (): Promise<Current | null> => {
  const who = await signedIn();
  return who && !who.mustChangePassword && !who.mustSetUpSecondStep ? who.current : null;
});

/** For the account page alone: the member, even one who must choose a new password, and whether they must. */
export async function getMemberChoosingPassword(): Promise<SignedIn> {
  const who = await signedIn();
  if (!who) redirect("/sign-in");
  return who;
}

/**
 * For the page that sets up a second step, and what it does: the member, even one who must set one
 * up before anything else. A password that must be changed comes first.
 */
export async function getMemberSettingUp(): Promise<SignedIn> {
  const who = await signedIn();
  if (!who) redirect("/sign-in");
  if (who.mustChangePassword) redirect("/account");
  return who;
}

async function withBrokerage(row: Member): Promise<Current> {
  return { ...row, OsmlsBrokerageKey: await brokerageKeyOf(db, row.OfficeKey), OsmlsPositions: await positionsOf(db, row.MemberKey), OsmlsAssists: await assistsOf(db, row.MemberKey) };
}

export async function requireMember(): Promise<Current> {
  const who = await signedIn();
  if (who?.mustChangePassword) redirect("/account");
  if (who?.mustSetUpSecondStep) redirect("/account/second-step");
  if (!who) redirect("/sign-in");
  return who.current;
}
