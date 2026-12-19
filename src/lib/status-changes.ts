import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import { member, statusChangeSettings, type Member } from "../db/schema";
import { can } from "./access";
import { ListingError } from "./listings";
import type { StandardStatus } from "./lookups";
import { actingStaff, checkedReason, takeAuthorityTurn } from "./members";
import { CHANGEABLE_FROM, STATUS_CHANGE_LEVELS, changesFrom, whoMayChange, type StatusChangeLevel, type StatusChangeRules } from "./rules/status";
import { SettingsMovedOn } from "./settings";

/*
 * Who may make each change of a listing's status, as this MLS has set it.
 *
 * For a status a listing is in and one it might go to, the setting names the
 * agent, the office, or MLS staff (rules/status.ts). It is kept like the expiry
 * rules: a screen, a reason, and a new version for each change. The first
 * version is what OSMLS did before this was a setting, so an installation that
 * upgrades changes nothing until its staff choose to.
 *
 * The setting is by standard status. It decides who may make a change, not
 * what a status means, and not what a listing needs before it may go there:
 * those checks (a close price for Closed, an agreement still running) are made
 * as before, whoever is acting.
 */

export type StatusChangeSettings = { version: number; rules: StatusChangeRules };

const notFound = () => new ListingError("Not found.");

/** The rules in force. Inside a write, pass the transaction, so that it never waits for a second connection. */
export async function latestStatusChangeSettings(reader: Pick<typeof db, "select"> = db): Promise<StatusChangeSettings> {
  const [row] = await reader.select().from(statusChangeSettings).orderBy(desc(statusChangeSettings.Version)).limit(1);
  if (!row) throw new Error("There are no status-change settings. Run the database migrations.");
  return { version: row.Version, rules: row.Rules as StatusChangeRules };
}

/** The rules in force, for the screen that changes them. Null for anyone who may not. */
export async function getStatusChangeSettingsForAdmin(actor: Member | null): Promise<StatusChangeSettings | null> {
  return can(actor, "settings") ? latestStatusChangeSettings() : null;
}

/** Every pair the setting has a say in: out of each status a listing can leave by its own side, to each other status. */
export const STATUS_CHANGES: readonly (readonly [StandardStatus, StandardStatus])[] = CHANGEABLE_FROM.flatMap((from) => changesFrom(from).map((to) => [from, to] as const));
export const changeName = (from: string, to: string) => `${from} to ${to}`;

export type StatusChangeHistory = { version: number; at: Date; by: string | null; reason: string | null; changes: { label: string; previous: string; next: string }[] };

/** Every change to the rules, newest first. Null for anyone who may not see the settings screen. */
export async function getStatusChangeHistory(actor: Member | null): Promise<StatusChangeHistory[] | null> {
  if (!can(actor, "settings")) return null;
  const rows = await db
    .select({ row: statusChangeSettings, by: member.MemberFullName })
    .from(statusChangeSettings)
    .leftJoin(member, eq(member.MemberKey, statusChangeSettings.ChangedByMemberKey))
    .orderBy(desc(statusChangeSettings.Version));
  return rows.map(({ row, by }, i) => {
    const now = row.Rules as StatusChangeRules;
    const before = rows[i + 1] ? (rows[i + 1].row.Rules as StatusChangeRules) : null;
    return {
      version: row.Version,
      at: row.ModificationTimestamp,
      by,
      reason: row.Reason,
      changes: before
        ? STATUS_CHANGES.filter(([from, to]) => whoMayChange(before, from, to) !== whoMayChange(now, from, to)).map(([from, to]) => ({
            label: changeName(from, to),
            previous: whoMayChange(before, from, to),
            next: whoMayChange(now, from, to),
          }))
        : [],
    };
  });
}

/**
 * Saves a new version of the rules, with a reason. `raw` gives, for each
 * change by name ("Active to Pending"), Agent, Office or Staff: every one must
 * be said, so that nothing is set by being left out. `basedOn` is the version
 * the person was looking at: if another has been saved since, this one is
 * refused rather than silently undoing it.
 *
 * A new version decides who may make a change from now on. It alters no
 * listing, and nothing already done.
 */
export async function saveStatusChangeSettings(actor: Member | null, raw: Record<string, unknown>, basedOn: unknown, reason: unknown): Promise<StatusChangeSettings> {
  if (!can(actor, "settings")) throw notFound();
  const errors: Record<string, string> = {};
  const rules: StatusChangeRules = {};
  for (const [from, to] of STATUS_CHANGES) {
    const given = raw[changeName(from, to)];
    if (!(STATUS_CHANGE_LEVELS as readonly unknown[]).includes(given)) errors[changeName(from, to)] = "Choose Agent, Office or Staff.";
    else if (given !== "Staff") (rules[from] ??= {})[to] = given as StatusChangeLevel;
  }
  if (Object.keys(errors).length > 0) throw new ListingError("Check what is marked in red.", errors);
  const why = checkedReason(reason);
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "settings");
    const current = await latestStatusChangeSettings(tx);
    if (Number(basedOn) !== current.version) throw new SettingsMovedOn("Someone else changed these rules while you were editing. The current ones are shown; make your change again.");
    if (STATUS_CHANGES.every(([from, to]) => whoMayChange(current.rules, from, to) === whoMayChange(rules, from, to))) return current;
    await tx.insert(statusChangeSettings).values({ Version: current.version + 1, Rules: rules as Record<string, Record<string, string>>, ChangedByMemberKey: by.MemberKey, Reason: why });
    return latestStatusChangeSettings(tx);
  });
}
