import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import { member, signInSettings, type Member } from "../db/schema";
import { can } from "./access";
import { ListingError } from "./listings";
import { checkedReason, takeAuthorityTurn } from "./members";
import { SettingsMovedOn } from "./settings";

/*
 * Who must have a second step at sign-in: this MLS's own policy, kept like its
 * other settings. A row for each change, never edited. As installed it is asked
 * of nobody, so installing or upgrading changes nothing for anyone: any member
 * may turn it on for themself.
 *
 * A member with a second step may have a device of their own trusted, so that it is asked
 * for their password and not for a code, until 30 days after they last gave a code. That is allowed as installed, and an
 * MLS can switch it off here.
 *
 * It is changed by whoever manages staff. It decides who may sign in to the
 * accounts that can change everyone else's access, and a setting that anyone
 * with "Manage settings" could relax would be a way round it.
 */

export const SECOND_STEP_REQUIRED_FOR = ["nobody", "staff", "everyone"] as const;
export type SecondStepRequiredFor = (typeof SECOND_STEP_REQUIRED_FOR)[number];
export const SECOND_STEP_REQUIRED_LABELS: Record<SecondStepRequiredFor, string> = {
  nobody: "Nobody: anyone may turn it on for themself",
  staff: "MLS staff",
  everyone: "Everyone",
};
export type SignInSettings = { version: number; secondStepRequiredFor: SecondStepRequiredFor; trustedDevicesAllowed: boolean };

const notFound = () => new ListingError("Not found.");

export async function latestSignInSettings(reader: Pick<typeof db, "select"> = db): Promise<SignInSettings> {
  const [row] = await reader.select().from(signInSettings).orderBy(desc(signInSettings.Version)).limit(1);
  if (!row) throw new Error("There are no sign-in settings. Run the database migrations.");
  return { version: row.Version, secondStepRequiredFor: row.SecondStepRequiredFor as SecondStepRequiredFor, trustedDevicesAllowed: row.TrustedDevicesAllowed };
}

/** Whether this MLS asks a second step of this member. */
export const secondStepAskedOf = (who: Pick<Member, "OsmlsRole">, settings: SignInSettings): boolean =>
  settings.secondStepRequiredFor === "everyone" || (settings.secondStepRequiredFor === "staff" && who.OsmlsRole === "staff");

/** Every change to the setting, newest first. Null for anyone who may not change it. */
export async function getSignInSettingsHistory(actor: Member | null) {
  if (!can(actor, "staff")) return null;
  const rows = await db
    .select({ row: signInSettings, by: member.MemberFullName })
    .from(signInSettings)
    .leftJoin(member, eq(member.MemberKey, signInSettings.ChangedByMemberKey))
    .orderBy(desc(signInSettings.Version));
  return rows.map(({ row, by }) => ({ version: row.Version, at: row.ModificationTimestamp, by, reason: row.Reason, secondStepRequiredFor: row.SecondStepRequiredFor as SecondStepRequiredFor, trustedDevicesAllowed: row.TrustedDevicesAllowed }));
}

/**
 * Changes who must have a second step at sign-in, and whether a device may be trusted, with a reason.
 * Those the first now covers set a second step up at their next sign-in. Where devices may no longer
 * be trusted, none is from that moment: the mark a trusted browser carries is no longer looked at
 * (src/lib/sign-in.ts).
 */
export async function saveSignInSettings(actor: Member | null, requiredFor: unknown, trustedDevices: unknown, basedOn: unknown, reason: unknown): Promise<SignInSettings> {
  if (!can(actor, "staff")) throw notFound();
  if (!SECOND_STEP_REQUIRED_FOR.includes(requiredFor as SecondStepRequiredFor)) throw new ListingError("Choose who must have a second step.", { secondStepRequiredFor: "Choose one." });
  if (trustedDevices !== "yes" && trustedDevices !== "no") throw new ListingError("Choose whether a device may be trusted.", { trustedDevicesAllowed: "Choose one." });
  const why = checkedReason(reason);
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    // As they are now: someone who lost the capability while the form was open changes nothing.
    const [by] = actor ? await tx.select().from(member).where(eq(member.MemberKey, actor.MemberKey)) : [];
    if (!by || !can(by, "staff")) throw notFound();
    const current = await latestSignInSettings(tx);
    if (Number(basedOn) !== current.version) throw new SettingsMovedOn("Someone else changed this setting while you were editing. The current one is shown; make your change again.");
    if (current.secondStepRequiredFor === requiredFor && current.trustedDevicesAllowed === (trustedDevices === "yes")) return current;
    await tx.insert(signInSettings).values({ Version: current.version + 1, SecondStepRequiredFor: requiredFor as SecondStepRequiredFor, TrustedDevicesAllowed: trustedDevices === "yes", ChangedByMemberKey: by.MemberKey, Reason: why });
    return latestSignInSettings(tx);
  });
}
