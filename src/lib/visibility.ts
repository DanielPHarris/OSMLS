import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import { member, visibilitySettings, type Member } from "../db/schema";
import { can } from "./access";
import { ListingError } from "./listings";
import { checkedReason, takeAuthorityTurn } from "./members";
import { SettingsMovedOn } from "./settings";

/*
 * Whether this MLS takes listings filed for their brokerage alone: its own
 * policy, kept like its other settings. A row for each change, never edited.
 * As installed it does not, so installing or upgrading changes nothing for
 * anyone.
 *
 * The setting decides whether a listing can be filed so from now on. A listing
 * already filed stays as it is, whoever may see it, until someone with
 * authority over it changes it.
 */

export type VisibilitySettings = { version: number; brokerageOnlyAllowed: boolean };

const notFound = () => new ListingError("Not found.");

export async function latestVisibilitySettings(reader: Pick<typeof db, "select"> = db): Promise<VisibilitySettings> {
  const [row] = await reader.select().from(visibilitySettings).orderBy(desc(visibilitySettings.Version)).limit(1);
  if (!row) throw new Error("There are no listing visibility settings. Run the database migrations.");
  return { version: row.Version, brokerageOnlyAllowed: row.BrokerageOnlyAllowed };
}

/** Every change to the setting, newest first. Null for anyone who may not change it. */
export async function getVisibilitySettingsHistory(actor: Member | null) {
  if (!can(actor, "settings")) return null;
  const rows = await db
    .select({ row: visibilitySettings, by: member.MemberFullName })
    .from(visibilitySettings)
    .leftJoin(member, eq(member.MemberKey, visibilitySettings.ChangedByMemberKey))
    .orderBy(desc(visibilitySettings.Version));
  return rows.map(({ row, by }) => ({ version: row.Version, at: row.ModificationTimestamp, by, reason: row.Reason, brokerageOnlyAllowed: row.BrokerageOnlyAllowed }));
}

/** Changes whether listings may be filed for their brokerage alone, with a reason. */
export async function saveVisibilitySettings(actor: Member | null, allowed: unknown, basedOn: unknown, reason: unknown): Promise<VisibilitySettings> {
  if (!can(actor, "settings")) throw notFound();
  if (allowed !== "yes" && allowed !== "no") throw new ListingError("Choose whether this MLS takes such listings.", { brokerageOnlyAllowed: "Choose whether this MLS takes such listings." });
  const why = checkedReason(reason);
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    // As they are now: someone who lost the capability while the form was open changes nothing.
    const [by] = actor ? await tx.select().from(member).where(eq(member.MemberKey, actor.MemberKey)) : [];
    if (!by || !can(by, "settings")) throw notFound();
    const current = await latestVisibilitySettings(tx);
    if (Number(basedOn) !== current.version) throw new SettingsMovedOn("Someone else changed this setting while you were editing. The current one is shown; make your change again.");
    if (current.brokerageOnlyAllowed === (allowed === "yes")) return current;
    await tx.insert(visibilitySettings).values({ Version: current.version + 1, BrokerageOnlyAllowed: allowed === "yes", ChangedByMemberKey: by.MemberKey, Reason: why });
    return latestVisibilitySettings(tx);
  });
}
