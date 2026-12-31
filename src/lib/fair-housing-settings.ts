import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import { fairHousingSettings, member, type Member } from "../db/schema";
import { can } from "./access";
import { aiProvider } from "./ai-provider";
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
 *
 * Who reads them is the same setting: nobody, the built-in rules, or an AI
 * provider the MLS has its own account with (fair-housing-ai.ts). AI reading
 * can be chosen only on a server that has a provider, and comes with a limit
 * on how many checks a month the MLS allows.
 */

export const READERS = ["off", "rules", "ai"] as const;
export type Reader = (typeof READERS)[number];
export type FairHousingSettings = { version: number; reader: Reader; aiMonthlyLimit: number };

/** The most checks a month an MLS can allow: a guard against a slip of the hand, not a recommendation. */
export const MAX_MONTHLY_LIMIT = 10_000_000;

const readerOf = (row: { RemindersOn: boolean; AiReading: boolean }): Reader => (!row.RemindersOn ? "off" : row.AiReading ? "ai" : "rules");

const notFound = () => new ListingError("Not found.");

export async function latestFairHousingSettings(reader: Pick<typeof db, "select"> = db): Promise<FairHousingSettings> {
  const [row] = await reader.select().from(fairHousingSettings).orderBy(desc(fairHousingSettings.Version)).limit(1);
  if (!row) throw new Error("There are no fair-housing settings. Run the database migrations.");
  return { version: row.Version, reader: readerOf(row), aiMonthlyLimit: row.AiMonthlyLimit };
}

/** Every change to the setting, newest first. Null for anyone who may not change it. */
export async function getFairHousingSettingsHistory(actor: Member | null) {
  if (!can(actor, "settings")) return null;
  const rows = await db
    .select({ row: fairHousingSettings, by: member.MemberFullName })
    .from(fairHousingSettings)
    .leftJoin(member, eq(member.MemberKey, fairHousingSettings.ChangedByMemberKey))
    .orderBy(desc(fairHousingSettings.Version));
  return rows.map(({ row, by }) => ({ version: row.Version, at: row.ModificationTimestamp, by, reason: row.Reason, reader: readerOf(row), aiMonthlyLimit: row.AiMonthlyLimit }));
}

/** Chooses who reads remarks, and the monthly limit where that is the AI, with a reason. */
export async function saveFairHousingSettings(actor: Member | null, reader: unknown, monthlyLimit: unknown, basedOn: unknown, reason: unknown): Promise<FairHousingSettings> {
  if (!can(actor, "settings")) throw notFound();
  if (!READERS.includes(reader as Reader)) throw new ListingError("Choose whether reminders are shown.", { reader: "Choose whether reminders are shown." });
  const to = reader as Reader;
  // The key is the operator's to set. Without one, choosing AI reading would change nothing anyone could see.
  if (to === "ai" && !aiProvider()) throw new ListingError("This server has no AI provider set up.", { reader: "This server has no AI provider set up, so AI reading cannot be chosen." });
  const limit = Number(typeof monthlyLimit === "string" ? monthlyLimit.trim() : monthlyLimit);
  if (to === "ai" && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_MONTHLY_LIMIT)) {
    const say = `Give a whole number of checks a month, from 1 to ${MAX_MONTHLY_LIMIT.toLocaleString("en-US")}.`;
    throw new ListingError(say, { aiMonthlyLimit: say });
  }
  const why = checkedReason(reason);
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    // As they are now: someone who lost the capability while the form was open changes nothing.
    const [by] = actor ? await tx.select().from(member).where(eq(member.MemberKey, actor.MemberKey)) : [];
    if (!by || !can(by, "settings")) throw notFound();
    const current = await latestFairHousingSettings(tx);
    if (Number(basedOn) !== current.version) throw new SettingsMovedOn("Someone else changed this setting while you were editing. The current one is shown; make your change again.");
    // The limit is only asked, and only changes, where the choice is AI reading.
    const aiMonthlyLimit = to === "ai" ? limit : current.aiMonthlyLimit;
    if (current.reader === to && current.aiMonthlyLimit === aiMonthlyLimit) return current;
    await tx.insert(fairHousingSettings).values({ Version: current.version + 1, RemindersOn: to !== "off", AiReading: to === "ai", AiMonthlyLimit: aiMonthlyLimit, ChangedByMemberKey: by.MemberKey, Reason: why });
    return latestFairHousingSettings(tx);
  });
}
