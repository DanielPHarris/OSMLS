const DAY = 86_400_000;
/** What a clock in the zone shows, as though it were UTC, so that two can be compared. */
const clock = (at: Date, timeZone: string) => Date.parse(`${at.toLocaleString("sv-SE", { timeZone }).replace(" ", "T")}Z`);

/**
 * The same time of day, so many calendar days ago where the MLS is. For sample
 * data and tests that need a past. Taking off 24 hours for each day is not the
 * same: between 11 p.m. and midnight in winter, a day in summer time comes out
 * one date late, and days on market one short.
 */
export function daysAgo(days: number, timeZone: string, now = new Date()): Date {
  const at = new Date(now.getTime() - days * DAY);
  return new Date(at.getTime() + (clock(now, timeZone) - days * DAY - clock(at, timeZone)));
}
