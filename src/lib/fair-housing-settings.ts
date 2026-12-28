import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import { fairHousingSettings, member, type Member } from "../db/schema";
import { can } from "./access";
import { ListingError } from "./listings";
import { checkedReason, takeAuthorityTurn } from "./members";
import { SettingsMovedOn } from "./settings";

/*
 * Whether remarks are read for fair-housing wording as they are written: this
 * MLS's choice, kept like its other settings. A row for each change, never
 * edited. As installed they are.
 *
 * The setting only shows or hides reminders to the person writing. Nothing
 * about a listing depends on it, and turning it off changes no listing.
 */

export type FairHousingSettings = { version: number; remindersOn: boolean };

const notFound = () => new ListingError("Not found.");

export async function latestFairHousingSettings(reader: Pick<typeof db, "select"> = db): Promise<FairHousingSettings> {
  const [row] = await reader.select().from(fairHousingSettings).orderBy(desc(fairHousingSettings.Version)).limit(1);
  if (!row) throw new Error("There are no fair-housing settings. Run the database migrations.");
  return { version: row.Version, remindersOn: row.RemindersOn };
}

/** Every change to the setting, newest first. Null for anyone who may not change it. */
export async function getFairHousingSettingsHistory(actor: Member | null) {
  if (!can(actor, "settings")) return null;
  const rows = await db
    .select({ row: fairHousingSettings, by: member.MemberFullName })
    .from(fairHousingSettings)
    .leftJoin(member, eq(member.MemberKey, fairHousingSettings.ChangedByMemberKey))
    .orderBy(desc(fairHousingSettings.Version));
  return rows.map(({ row, by }) => ({ version: row.Version, at: row.ModificationTimestamp, by, reason: row.Reason, remindersOn: row.RemindersOn }));
}

/** Turns the reminders on or off, with a reason. */
export async function saveFairHousingSettings(actor: Member | null, on: unknown, basedOn: unknown, reason: unknown): Promise<FairHousingSettings> {
  if (!can(actor, "settings")) throw notFound();
  if (on !== "yes" && on !== "no") throw new ListingError("Choose whether reminders are shown.", { remindersOn: "Choose whether reminders are shown." });
  const why = checkedReason(reason);
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    // As they are now: someone who lost the capability while the form was open changes nothing.
    const [by] = actor ? await tx.select().from(member).where(eq(member.MemberKey, actor.MemberKey)) : [];
    if (!by || !can(by, "settings")) throw notFound();
    const current = await latestFairHousingSettings(tx);
    if (Number(basedOn) !== current.version) throw new SettingsMovedOn("Someone else changed this setting while you were editing. The current one is shown; make your change again.");
    if (current.remindersOn === (on === "yes")) return current;
    await tx.insert(fairHousingSettings).values({ Version: current.version + 1, RemindersOn: on === "yes", ChangedByMemberKey: by.MemberKey, Reason: why });
    return latestFairHousingSettings(tx);
  });
}
