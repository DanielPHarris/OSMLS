import { and, asc, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { responsibleBrokerOfListing } from "./positions";
import { db } from "../db";
import { expirationSettings, historyTransactional, listingAgreement, member, office, property, type Member } from "../db/schema";
import { can, isStaff } from "./access";
import {
  EXPIRING_CHOICES,
  MAX_DAYS_AFTER,
  MAX_NOTICE_DAYS,
  addDays,
  expiresByRule,
  latestExpirationSettings,
  leavesAt,
  reachesFrom,
  ruleInWords,
  toExpirationSettings,
  type ExpirationSettings,
} from "./expiration-rules";
import { ListingError, localDate, lockListing } from "./listings";
import type { StandardStatus } from "./lookups";
import { appUrl, mailEnabled, sendMail, type Mail } from "./mail";
import { currentSettings } from "./market-time";
import { actingStaff, checkedReason, takeAuthorityTurn } from "./members";
import { SettingsMovedOn } from "./settings";

/*
 * Listings whose agreements have ended: the settings staff change, the listings
 * OSMLS expires by itself, and what it tells their agents.
 *
 * This is the first thing OSMLS does to a listing with no person acting. Each
 * such change is written into history as OSMLS's own, with the rule applied in
 * words and the version of the settings it came from (schema.ts). It is one
 * more task for the scheduled command, not a way of writing rules.
 */

const notFound = () => new ListingError("Not found.");

// ---- The settings ----

export type ExpirationChange = { version: number; at: Date; by: string | null; reason: string | null; changes: { label: string; previous: string; next: string }[] };

/** How a status's rule reads on a screen. */
export const ruleText = (days: number | undefined): string =>
  days == null ? "Never" : days === 0 ? "At the end of the agreement's last day" : `${days} ${days === 1 ? "day" : "days"} after the agreement's last day`;
const noticeText = (days: number) => (days === 0 ? "No warning" : `${days} ${days === 1 ? "day" : "days"} before`);

/** The rules in force, for the screen that changes them. Null for anyone who may not. */
export async function getExpirationSettingsForAdmin(actor: Member | null): Promise<ExpirationSettings | null> {
  return can(actor, "settings") ? latestExpirationSettings() : null;
}

/** Every change to the rules, newest first. Null for anyone who may not see the settings screen. */
export async function getExpirationHistory(actor: Member | null): Promise<ExpirationChange[] | null> {
  if (!can(actor, "settings")) return null;
  const rows = await db
    .select({ row: expirationSettings, by: member.MemberFullName })
    .from(expirationSettings)
    .leftJoin(member, eq(member.MemberKey, expirationSettings.ChangedByMemberKey))
    .orderBy(desc(expirationSettings.Version));
  return rows.map(({ row, by }, i) => {
    const now = toExpirationSettings(row);
    const before = rows[i + 1] ? toExpirationSettings(rows[i + 1].row) : null;
    return {
      version: row.Version,
      at: row.ModificationTimestamp,
      by,
      reason: row.Reason,
      changes: before
        ? [
            ...EXPIRING_CHOICES.filter((s) => before.expiresAfterDays[s] !== now.expiresAfterDays[s]).map((s) => ({ label: s, previous: ruleText(before.expiresAfterDays[s]), next: ruleText(now.expiresAfterDays[s]) })),
            ...(before.noticeDays !== now.noticeDays ? [{ label: "Warning to the listing agent", previous: noticeText(before.noticeDays), next: noticeText(now.noticeDays) }] : []),
          ]
        : [],
    };
  });
}

const blank = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");
/** A whole number of days from 0 to `most`, or what is wrong with what was given. */
function wholeDays(given: unknown, most: number, what: string): number | string {
  const written = typeof given === "number" ? String(given) : typeof given === "string" ? given.trim() : "";
  if (!/^\d+$/.test(written)) return `${what}: enter a whole number of days.`;
  const days = Number(written);
  return days > most ? `${what}: enter ${most} days or fewer.` : days;
}

/**
 * Saves a new version of the rules, with a reason. `raw` gives, for each
 * status, a number of days, or blank for never; and the days of warning.
 * `basedOn` is the version the person was looking at: if another has been
 * saved since, this one is refused rather than silently undoing it.
 *
 * The new version applies to agreements that end from now on. A listing already
 * past its date is not reached by it (expiresByRule): changing a rule never
 * takes listings off the market the moment it is saved.
 */
export async function saveExpirationSettings(actor: Member | null, raw: { days?: Record<string, unknown>; noticeDays?: unknown }, basedOn: unknown, reason: unknown): Promise<ExpirationSettings> {
  if (!can(actor, "settings")) throw notFound();
  const errors: Record<string, string> = {};
  const expiresAfterDays: Partial<Record<StandardStatus, number>> = {};
  for (const status of EXPIRING_CHOICES) {
    const given = raw.days?.[status];
    if (blank(given)) continue;
    const read = wholeDays(given, MAX_DAYS_AFTER, status);
    if (typeof read === "number") expiresAfterDays[status] = read;
    else errors[`days.${status}`] = read;
  }
  const notice = blank(raw.noticeDays) ? "Enter a number of days, or 0 for no warning." : wholeDays(raw.noticeDays, MAX_NOTICE_DAYS, "Warning");
  if (typeof notice === "string") errors.noticeDays = notice;
  if (Object.keys(errors).length > 0 || typeof notice === "string") throw new ListingError("Check what is marked in red.", errors);
  const noticeDays = notice;
  const why = checkedReason(reason);
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "settings");
    const current = await latestExpirationSettings(tx);
    if (Number(basedOn) !== current.version) throw new SettingsMovedOn("Someone else changed these rules while you were editing. The current ones are shown; make your change again.");
    if (current.noticeDays === noticeDays && EXPIRING_CHOICES.every((s) => current.expiresAfterDays[s] === expiresAfterDays[s])) return current;
    await tx.insert(expirationSettings).values({ Version: current.version + 1, ExpiresAfterDays: expiresAfterDays, NoticeDays: noticeDays, ChangedByMemberKey: by.MemberKey, Reason: why });
    return latestExpirationSettings(tx);
  });
}

// ---- What staff are shown ----

const OPEN: readonly string[] = EXPIRING_CHOICES;

export type AgreementRow = { ListingKey: string; ListingId: string; UnparsedAddress: string; StandardStatus: string; ExpirationDate: string | null; agentName: string; agentWithBrokerage: boolean };

/**
 * Open listings that need someone to look at them, for MLS staff:
 * - `pastDate`: the agreement's date has passed and the listing is still open. Its status never expires by itself, or
 *   it was already past its date when the rule was changed, which a change of rule does not reach.
 * - `noDate`: entered before the date was asked for. It never expires by itself.
 * - `noAgent`: its listing agent has left the brokerage that holds it, or is suspended, so nobody but staff can act
 *   on it, and nobody is warned before it expires.
 * Each list stops at `limit`; `counts` are of all of them, and `byStatus` of those past their date.
 */
export async function agreementsNeedingAttention(actor: Member | null, limit = 200) {
  if (!isStaff(actor)) return null;
  const { timeZone } = await currentSettings();
  const today = localDate(new Date(), timeZone);
  const rows = await db
    .select({
      ListingKey: property.ListingKey, ListingId: property.ListingId, UnparsedAddress: property.UnparsedAddress, StandardStatus: property.StandardStatus,
      heldBy: property.OsmlsBrokerageKey, ExpirationDate: listingAgreement.ExpirationDate,
      agentName: member.MemberFullName, agentStatus: member.MemberStatus, agentRole: member.OsmlsRole, agentBrokerage: office.OsmlsBrokerageKey,
    })
    .from(property)
    .innerJoin(member, eq(member.MemberKey, property.ListAgentKey))
    .leftJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .leftJoin(listingAgreement, eq(listingAgreement.ListingKey, property.ListingKey))
    .where(inArray(property.StandardStatus, OPEN as string[]))
    .orderBy(asc(listingAgreement.ExpirationDate), asc(property.ListingId));
  const out: AgreementRow[] = [];
  for (const r of rows) {
    // Active, an agent, and in an office of the brokerage that holds the listing.
    const withBrokerage = r.agentStatus === "Active" && r.agentRole === "agent" && r.agentBrokerage != null && r.agentBrokerage === r.heldBy;
    out.push({ ListingKey: r.ListingKey, ListingId: r.ListingId, UnparsedAddress: r.UnparsedAddress, StandardStatus: r.StandardStatus, ExpirationDate: r.ExpirationDate, agentName: r.agentName, agentWithBrokerage: withBrokerage });
  }
  const pastDate = out.filter((r) => r.ExpirationDate != null && r.ExpirationDate < today);
  const noDate = out.filter((r) => r.ExpirationDate == null);
  const noAgent = out.filter((r) => !r.agentWithBrokerage);
  const byStatus: Record<string, number> = {};
  for (const r of pastDate) byStatus[r.StandardStatus] = (byStatus[r.StandardStatus] ?? 0) + 1;
  return {
    today,
    counts: { pastDate: pastDate.length, noDate: noDate.length, noAgent: noAgent.length },
    byStatus,
    pastDate: pastDate.slice(0, limit),
    noDate: noDate.slice(0, limit),
    noAgent: noAgent.slice(0, limit),
  };
}

// ---- Expiring listings ----

const PAGE_SIZE = 500;
const MAX_PAGES_PER_RUN = 20;

/**
 * Expires every listing whose time is up, each in a transaction of its own, so
 * that one that cannot be done does not hold up the rest.
 *
 * A listing is looked at again under its lock, since it may have been extended,
 * moved to a status that does not expire, or corrected by staff since it was
 * found. The change is dated to the moment the agreement ran out, so that
 * market time and "when did it expire" are exact however late this runs; the
 * listing's last-modified time is now, because that is what a system reading
 * the feed asks about. A status change made since the agreement ran out is
 * never put after: the expiry is then dated to that change.
 */
export async function expireListings(options: { now?: Date; pageSize?: number } = {}): Promise<{ expired: number; leftAsTheyAre: number; failed: number; more: boolean }> {
  const now = options.now ?? new Date();
  const PAGE = options.pageSize ?? PAGE_SIZE;
  const { timeZone } = await currentSettings();
  const today = localDate(now, timeZone);
  const rules = await latestExpirationSettings();
  // Only the listings these rules expire: in a status that expires, its last day over, and its agreement ended since
  // the rule for that status became what it is. Listings a rule does not reach are never read here, so however many
  // of them there are, they cannot stand in front of one that is due.
  const due = (Object.keys(rules.expiresAfterDays) as StandardStatus[]).flatMap((status) => {
    const from = reachesFrom(rules, status, timeZone);
    if (from == null) return [];
    return [and(eq(property.StandardStatus, status), lt(listingAgreement.ExpirationDate, addDays(today, -rules.expiresAfterDays[status]!)), gte(listingAgreement.ExpirationDate, from))];
  });
  if (due.length === 0) return { expired: 0, leftAsTheyAre: 0, failed: 0, more: false };
  let expired = 0, leftAsTheyAre = 0, failed = 0, more = false;
  // In pages, each beginning after the last: one that fails, or is left alone when looked at again, is passed, not met again.
  let after: { date: string; key: string } | null = null;
  for (let page = 0; ; page++) {
    const found: { ListingKey: string; ExpirationDate: string }[] = await db
      .select({ ListingKey: property.ListingKey, ExpirationDate: listingAgreement.ExpirationDate })
      .from(property)
      .innerJoin(listingAgreement, eq(listingAgreement.ListingKey, property.ListingKey))
      .where(and(or(...due), after ? sql`(${listingAgreement.ExpirationDate}, ${property.ListingKey}) > (${after.date}::date, ${after.key}::uuid)` : undefined))
      .orderBy(asc(listingAgreement.ExpirationDate), asc(property.ListingKey))
      .limit(PAGE);
    if (found.length === 0) break;
    if (page >= MAX_PAGES_PER_RUN) {
      // A great many at once: the rest wait for the next run, which begins with them.
      more = true;
      break;
    }
    after = { date: found[found.length - 1].ExpirationDate, key: found[found.length - 1].ListingKey };
    for (const { ListingKey } of found) {
      try {
        const done = await db.transaction(async (tx) => {
          const listing = await lockListing(tx, ListingKey);
          const [agreement] = await tx.select().from(listingAgreement).where(eq(listingAgreement.ListingKey, ListingKey)).for("update");
          // Read again inside: a rule saved a moment ago is the rule.
          const inForce = await latestExpirationSettings(tx);
          if (!agreement || !expiresByRule(inForce, listing.StandardStatus, agreement.ExpirationDate, today, timeZone)) return false;
          const ranOut = leavesAt(inForce, listing.StandardStatus, agreement.ExpirationDate, timeZone)!;
          const at = new Date(Math.max(ranOut.getTime(), listing.StatusChangeTimestamp.getTime()));
          await tx.update(property).set({ StandardStatus: "Expired", StatusChangeTimestamp: at, ModificationTimestamp: now }).where(eq(property.ListingKey, ListingKey));
          await tx.insert(historyTransactional).values({
            ResourceRecordKey: listing.ListingKey,
            ResourceRecordID: listing.ListingId,
            ClassName: listing.PropertyType,
            FieldName: "StandardStatus",
            PreviousValue: listing.StandardStatus,
            NewValue: "Expired",
            ChangeType: "Expired",
            ModificationTimestamp: at,
            OsmlsChangedBySystem: true,
            OsmlsRule: ruleInWords(inForce, listing.StandardStatus, agreement.ExpirationDate),
            OsmlsRuleVersion: inForce.version,
          });
          await tx.update(listingAgreement).set({ OsmlsExpiredNoticeOwed: true }).where(eq(listingAgreement.ListingKey, ListingKey));
          return true;
        });
        if (done) expired++;
        else leftAsTheyAre++;
      } catch {
        failed++;
      }
    }
    if (found.length < PAGE) break;
  }
  return { expired, leftAsTheyAre, failed, more };
}

// ---- Telling the listing agent ----

export type Send = (mail: Mail) => Promise<void>;

/**
 * Tells listing agents of agreements about to end, and of listings OSMLS has
 * expired. Each is told once: a warning is marked with the date it was about,
 * so an extended agreement is warned about afresh when its new date nears.
 *
 * The listing agent is told, while they are active and still with the
 * brokerage that holds the listing: the date is confidential, and an agent who
 * has left is no longer shown it. Where the agent cannot be told, whoever
 * answers for the listing is told in their place: the responsible broker of
 * the office it is serviced from, or failing that of the brokerage that holds
 * it (positions.ts). Where there is no one to tell, nothing is sent, and the
 * listing expires on its date all the same. A message
 * the mail server did not take is tried again at the next run.
 */
export async function sendExpiryNotices(options: { now?: Date; send?: Send } = {}): Promise<{ warned: number; told: number; noOne: number; failed: number }> {
  const out = { warned: 0, told: 0, noOne: 0, failed: 0 };
  const { now = new Date(), send = sendMail } = options;
  // With no email set up there is nothing to send by. The warnings are not owed later: they are about dates, which pass.
  if (send === sendMail && !mailEnabled()) return out;
  const { timeZone } = await currentSettings();
  const today = localDate(now, timeZone);
  const rules = await latestExpirationSettings();
  const expiring = Object.keys(rules.expiresAfterDays);
  const from = {
    ListingKey: property.ListingKey, ListingId: property.ListingId, UnparsedAddress: property.UnparsedAddress, StandardStatus: property.StandardStatus,
    heldBy: property.OsmlsBrokerageKey, servicedFrom: property.ListOfficeKey, ExpirationDate: listingAgreement.ExpirationDate,
    agentEmail: member.MemberEmail, agentName: member.MemberFullName, agentStatus: member.MemberStatus, agentRole: member.OsmlsRole, agentBrokerage: office.OsmlsBrokerageKey,
  };
  const listed = () =>
    db
      .select(from)
      .from(property)
      .innerJoin(listingAgreement, eq(listingAgreement.ListingKey, property.ListingKey))
      .innerJoin(member, eq(member.MemberKey, property.ListAgentKey))
      .leftJoin(office, eq(office.OfficeKey, member.OfficeKey));
  type Row = Awaited<ReturnType<typeof listed>>[number];
  // Active, an agent, and in an office of the brokerage that holds the listing.
  const agentCanBeTold = (r: Row): boolean => r.agentStatus === "Active" && r.agentRole === "agent" && r.agentBrokerage != null && r.agentBrokerage === r.heldBy;
  /**
   * Who is told, and whether in the agent's place: null where there is no one.
   *
   * Asked just before each message is sent, of the listing and its agent as they are then, not as they were when
   * the list was drawn up: someone suspended, or gone to another brokerage, while earlier messages were going out
   * is not told a date that is no longer theirs to know. Undefined where the listing itself has changed meanwhile:
   * it is left for the next run.
   */
  const toTell = async (seen: Row): Promise<{ email: string; inPlaceOf: string | null } | null | undefined> => {
    const [r] = await listed().where(eq(property.ListingKey, seen.ListingKey));
    if (!r || r.ExpirationDate !== seen.ExpirationDate || r.StandardStatus !== seen.StandardStatus) return undefined;
    if (agentCanBeTold(r)) return { email: r.agentEmail, inPlaceOf: null };
    const broker = await responsibleBrokerOfListing(db, { ListOfficeKey: r.servicedFrom, OsmlsBrokerageKey: r.heldBy });
    return broker ? { email: broker.email, inPlaceOf: r.agentName } : null;
  };
  const inPlace = (name: string) => `You are told as the responsible broker: the listing's agent, ${name}, has left the brokerage or is suspended, and cannot be.`;
  const link = (r: Row) => `${appUrl()}/listings/${r.ListingKey}`;

  // Agreements within the warning period, not yet warned about for this date.
  if (rules.noticeDays > 0 && expiring.length > 0) {
    const due = await listed().where(
      and(
        inArray(property.StandardStatus, expiring),
        sql`${listingAgreement.ExpirationDate} >= ${today}::date`,
        sql`${listingAgreement.ExpirationDate} <= ${addDays(today, rules.noticeDays)}::date`,
        sql`${listingAgreement.OsmlsNoticeSentFor} is distinct from ${listingAgreement.ExpirationDate}`,
      ),
    );
    for (const r of due) {
      const mark = () => db.update(listingAgreement).set({ OsmlsNoticeSentFor: r.ExpirationDate }).where(and(eq(listingAgreement.ListingKey, r.ListingKey), eq(listingAgreement.ExpirationDate, r.ExpirationDate)));
      const who = await toTell(r);
      if (who === undefined) continue;
      if (!who) {
        await mark();
        out.noOne++;
        continue;
      }
      const days = rules.expiresAfterDays[r.StandardStatus as StandardStatus] ?? 0;
      try {
        await send({
          to: who.email,
          subject: `Listing ${r.ListingId}: the listing agreement ends on ${r.ExpirationDate}`,
          text: [
            `The listing agreement for ${r.UnparsedAddress} (listing ${r.ListingId}) ends on ${r.ExpirationDate}.`,
            "",
            days === 0
              ? `At the end of that day the listing will be marked Expired and will leave the market.`
              : `${days} ${days === 1 ? "day" : "days"} after that, the listing will be marked Expired and will leave the market.`,
            "",
            `If the agreement has been extended, open the listing, choose Edit listing, and change "Listing agreement expires" to the new date before then:`,
            link(r),
            "",
            who.inPlaceOf ? inPlace(who.inPlaceOf) : "Only you, your responsible broker and managers, and MLS staff are shown this date.",
          ].join("\n"),
        });
        await mark();
        out.warned++;
      } catch {
        out.failed++;
      }
    }
  }

  // Listings OSMLS expired, whose agents have not yet been told.
  const owed = await listed().where(eq(listingAgreement.OsmlsExpiredNoticeOwed, true));
  for (const r of owed) {
    const settle = () => db.update(listingAgreement).set({ OsmlsExpiredNoticeOwed: false }).where(eq(listingAgreement.ListingKey, r.ListingKey));
    const who = r.StandardStatus === "Expired" ? await toTell(r) : null;
    if (who === undefined) continue;
    if (!who) {
      await settle();
      out.noOne++;
      continue;
    }
    try {
      await send({
        to: who.email,
        subject: `Listing ${r.ListingId} has expired`,
        text: [
          `The listing agreement for ${r.UnparsedAddress} (listing ${r.ListingId}) ended on ${r.ExpirationDate}, and the listing has been marked Expired. It is no longer on the market.`,
          "",
          "If the agreement was extended, ask MLS staff to put the listing back, and have the new date ready.",
          link(r),
          ...(who.inPlaceOf ? ["", inPlace(who.inPlaceOf)] : []),
        ].join("\n"),
      });
      await settle();
      out.told++;
    } catch {
      out.failed++;
    }
  }
  return out;
}
