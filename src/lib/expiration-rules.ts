import { desc } from "drizzle-orm";
import { db } from "../db";
import { expirationSettings } from "../db/schema";
import { STANDARD_STATUSES, type StandardStatus } from "./lookups";
import { isTerminal } from "./rules/status";

/*
 * When a listing leaves the market because its agreement has ended: the rules
 * as an MLS has set them, and what follows from them for one listing. Nothing
 * here changes anything; expiration.ts does that. Kept apart so that
 * listings.ts can ask these questions without the two files leaning on each
 * other.
 *
 * The rules are settings, not program code, because MLSs differ: some expire a
 * listing under contract and some do not, and one waits days where another
 * does not. Each rule has a fixed meaning the program understands. It is not a
 * language for writing rules in.
 */

/** The statuses a listing can be in when its agreement ends: every status that is not itself an ending. */
export const EXPIRING_CHOICES: readonly StandardStatus[] = STANDARD_STATUSES.filter((s) => !isTerminal(s));
export const MAX_DAYS_AFTER = 365;
export const MAX_NOTICE_DAYS = 60;

export type ExpirationSettings = {
  version: number;
  /** When this version was saved. */
  savedAt: Date;
  /**
   * For each status that expires, since when its rule has been what it is now.
   * The rule reaches only agreements that run out after that moment. It is the
   * rule for the status that counts, not the version: saving a change to
   * something else leaves this as it was.
   */
  inForceSince: Partial<Record<StandardStatus, Date>>;
  /** For each status that expires, how many days after the agreement's last day. A status not here never expires by itself. */
  expiresAfterDays: Partial<Record<StandardStatus, number>>;
  /** How many days before the agreement's last day its agent is told. 0 sends no warning. */
  noticeDays: number;
};

type Row = typeof expirationSettings.$inferSelect;

const daysIn = (row: Row): Partial<Record<StandardStatus, number>> => {
  const expiresAfterDays: Partial<Record<StandardStatus, number>> = {};
  for (const status of EXPIRING_CHOICES) {
    const days = row.ExpiresAfterDays[status];
    if (Number.isInteger(days) && days >= 0 && days <= MAX_DAYS_AFTER) expiresAfterDays[status] = days;
  }
  return expiresAfterDays;
};

/** One version, given it and those before it, newest first. */
export function toExpirationSettings(row: Row, earlier: readonly Row[] = []): ExpirationSettings {
  const expiresAfterDays = daysIn(row);
  const inForceSince: Partial<Record<StandardStatus, Date>> = {};
  for (const status of Object.keys(expiresAfterDays) as StandardStatus[]) {
    let since = row.ModificationTimestamp;
    // Back through the versions for as long as this status's rule was the same.
    for (const before of earlier) {
      if (daysIn(before)[status] !== expiresAfterDays[status]) break;
      since = before.ModificationTimestamp;
    }
    inForceSince[status] = since;
  }
  return { version: row.Version, savedAt: row.ModificationTimestamp, expiresAfterDays, inForceSince, noticeDays: row.NoticeDays };
}

/** The rules in force. Inside a write, pass the transaction, so that it never waits for a second connection. */
export async function latestExpirationSettings(reader: Pick<typeof db, "select"> = db): Promise<ExpirationSettings> {
  // Every version, to know since when each status's rule has stood. There is one for each change staff have made.
  const [row, ...earlier] = await reader.select().from(expirationSettings).orderBy(desc(expirationSettings.Version));
  if (!row) throw new Error("There are no expiration settings. Run the database migrations.");
  return toExpirationSettings(row, earlier);
}

/** A calendar date some days on from another. */
export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/**
 * The moment a calendar date begins in a time zone. Where a clock change
 * leaves the day without a midnight, the first moment the day has.
 */
export function startOfDay(date: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  // What the zone's clock reads at a moment, taken as if it were UTC: the difference is the zone's offset then.
  const read = (at: number) => {
    const p = Object.fromEntries(parts.formatToParts(new Date(at)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  };
  let at = wall;
  // Twice: the offset at the first guess may not be the offset at the answer, around a clock change.
  for (let turn = 0; turn < 2; turn++) at = wall - (read(at) - at);
  // A day that begins after midnight: step to the first moment that reads as this date.
  while (read(at) < wall) at += 15 * 60_000;
  return new Date(at);
}

/** The last day a listing in this status stays on the market under these rules, or null if it never expires by itself. */
export function lastDay(settings: ExpirationSettings, status: string, expirationDate: string): string | null {
  const days = settings.expiresAfterDays[status as StandardStatus];
  return days == null ? null : addDays(expirationDate, days);
}

/** The moment a listing in this status leaves the market: the end of its last day, in the MLS's time zone. Null if it never does by itself. */
export function leavesAt(settings: ExpirationSettings, status: string, expirationDate: string, timeZone: string): Date | null {
  const last = lastDay(settings, status, expirationDate);
  return last == null ? null : startOfDay(addDays(last, 1), timeZone);
}

/**
 * Whether a listing's time is up: its last day under these rules has passed, by
 * the MLS's own date. This is so whether or not OSMLS has got to it yet.
 */
export function timeIsUp(settings: ExpirationSettings, status: string, expirationDate: string, today: string): boolean {
  const last = lastDay(settings, status, expirationDate);
  return last != null && last < today;
}

/**
 * The earliest expiration date the rule for a status reaches, or null where the
 * status never expires. A rule reaches an agreement only if the agreement
 * itself ended after the rule became what it is: a change of rule never
 * reaches back to an agreement that had already ended, however many days the
 * rule then waits. It is the end of the agreement that is compared, not the
 * day the listing would leave the market: with a rule that waits a week, an
 * agreement that ended two days before the rule would otherwise be caught by
 * it five days later.
 */
export function reachesFrom(settings: ExpirationSettings, status: string, timeZone: string): string | null {
  const since = settings.inForceSince[status as StandardStatus];
  if (since == null) return null;
  // An agreement dated D ends as the day after D begins. The first D whose end is not before `since`:
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(since);
  // `since` on the stroke of midnight is the end of the day before; any later, of that day itself.
  return startOfDay(day, timeZone).getTime() === since.getTime() ? addDays(day, -1) : day;
}

/**
 * Whether OSMLS expires the listing by itself: its time is up, and its
 * agreement ended after the rule for its status became what it is
 * (reachesFrom). A listing whose agreement had already ended when the rule
 * changed is left as it is, for MLS staff to deal with.
 */
export function expiresByRule(settings: ExpirationSettings, status: string, expirationDate: string, today: string, timeZone: string): boolean {
  if (!timeIsUp(settings, status, expirationDate, today)) return false;
  const from = reachesFrom(settings, status, timeZone);
  return from != null && expirationDate >= from;
}

/** The rule, in words, as it is written into history when OSMLS applies it. */
export function ruleInWords(settings: ExpirationSettings, status: string, expirationDate: string): string {
  const days = settings.expiresAfterDays[status as StandardStatus] ?? 0;
  return days === 0
    ? `Listing agreement ended ${expirationDate}. A listing that is ${status} expires at the end of that day.`
    : `Listing agreement ended ${expirationDate}. A listing that is ${status} expires ${days} ${days === 1 ? "day" : "days"} after that.`;
}
