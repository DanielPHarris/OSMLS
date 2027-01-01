import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, between, count, desc, eq, gte, ilike, inArray, isNotNull, lte, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "../db";
import { FILES_LOCK, INSTALLATION_ID_SQL, mediaFolderOwner } from "./backup";
import {
  historyTransactional,
  listingAgreement,
  statusChangeSettings,
  marketTimeSettings,
  media,
  member,
  office,
  property,
  visibilitySettings,
  type Member,
  type Property,
} from "../db/schema";
import { BROKERAGE_ONLY, assistsWith, authorityOver, managesListing, canViewDocument, canViewExpiration, canViewShowing, isListingAgent, seesListing, sightOf, worksOnListing, type InBrokerage, type Sight, type Viewer, type WithAssisting, type WithPositions } from "./access";
import { assistsOf, brokerageKeyOf, positionsOf, withBrokerage } from "./brokerage";
import { listFieldDefinitions } from "./field-definitions";
import { answerAsText, answersOf, changedAnswers, checkAnswers, fieldsFor, type Answers, type FieldCriteria, type FieldDefinition } from "./listing-fields";
import { monthlyDuesSql, relationErrors } from "./rules/field-relations";
import { datesInFuture, money, parseListingInput, type FieldErrors, type ListingInput } from "./listing-input";
import { expiresByRule, latestExpirationSettings, timeIsUp } from "./expiration-rules";
import { PROPERTY_TYPES, STANDARD_STATUSES, type PropertyType, type SeenBy, type StandardStatus } from "./lookups";
import { MAX_PHOTO_BYTES, MAX_PHOTOS_PER_LISTING, MAX_SEARCH_RESULTS, hasRooms } from "./rules/local";
import { currentSettings, getMarketTime, marketFactsJoin, readsEachListing, type MarketTime } from "./market-time";
import { isCalendarDate, isOwnKey } from "./validation";
import { INITIAL_STATUSES, changeTypeForStatus, isTerminal, whoMayChange, type StatusChangeRules } from "./rules/status";

export type Actor = Pick<Member, "MemberKey" | "MemberMlsId" | "OsmlsRole" | "OfficeKey" | "MemberStatus"> & InBrokerage & WithPositions & WithAssisting;

/** A request that was understood but is not allowed or not valid. Safe to show to the user. */
export class ListingError extends Error {
  constructor(
    message: string,
    public fieldErrors: FieldErrors = {},
  ) {
    super(message);
  }
}

export const mediaDir = () => path.resolve(process.env.MEDIA_DIR ?? "./data/media");

// Fields whose changes are recorded in history, one row per field.
const TRACKED_FIELDS = [
  "StandardStatus",
  "ListPrice",
  "PropertyType",
  "ListingContractDate",
  "StreetNumber",
  "StreetName",
  "UnitNumber",
  "City",
  "StateOrProvince",
  "PostalCode",
  "CountyOrParish",
  "ParcelNumber",
  "BedroomsTotal",
  "BathroomsTotalInteger",
  "LivingArea",
  "LotSizeAcres",
  "YearBuilt",
  "PublicRemarks",
  "ShowingInstructions",
  "ShowingRequirements",
  "ShowingContactName",
  "ShowingContactPhone",
  "ShowingContactType",
  "LockBoxType",
  "LockBoxLocation",
  "Latitude",
  "Longitude",
  "ClosePrice",
  "CloseDate",
  "OsmlsBuyerRepresentation",
  "BuyerAgentFullName",
  "BuyerOfficeName",
  "OsmlsSeenBy",
  "InternetAddressDisplayYN",
] as const satisfies readonly (keyof ListingInput)[];

const asText = (v: unknown): string | null =>
  Array.isArray(v) ? (v.length ? v.join(", ") : null) : v == null ? null : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);

/** A copy of the listing with its showing details blanked. See canViewShowing in access.ts. */
export function withoutShowing(listing: Property): Property {
  return {
    ...listing,
    ShowingInstructions: null,
    ShowingRequirements: [],
    ShowingContactName: null,
    ShowingContactPhone: null,
    ShowingContactType: [],
    LockBoxType: [],
    LockBoxLocation: null,
  };
}

function unparsedAddress(v: ListingInput): string {
  const unit = v.UnitNumber ? ` #${v.UnitNumber}` : "";
  return `${v.StreetNumber} ${v.StreetName}${unit}, ${v.City}, ${v.StateOrProvince} ${v.PostalCode}`;
}

/** The calendar date of a moment in a time zone, as YYYY-MM-DD. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** The calendar date of a moment in the MLS's time zone, which is one of the market-time settings. */
export const mlsDate = async (at: Date): Promise<string> => localDate(at, (await currentSettings()).timeZone);

/**
 * When a change is taken to have happened. Normally now. The seed script and
 * tests may supply a past moment so that demo listings have a past; no screen,
 * form, or request can, because nothing that handles them passes this.
 */
export type ChangeTime = { at?: Date };

export function canEdit(actor: Actor, listing: Pick<Property, "ListAgentKey" | "ListOfficeKey" | "OsmlsBrokerageKey">): boolean {
  return actor.OsmlsRole === "staff" || worksOnListing(actor, listing);
}

/**
 * What someone working on a listing is told when its agreement has run out, in the time before OSMLS marks it
 * Expired. The date is given only to those who are shown it: `date` is null for anyone else.
 */
export const agreementEnded = (date: string | null) =>
  `This listing's agreement ${date ? `ended on ${date}` : "has ended"}, so the listing is expiring and can no longer be changed. If the agreement was extended, ask MLS staff.`;

/** What anyone is told of a listing that is not there, and of one that is not theirs to see. The two are never told apart. */
export const LISTING_NOT_FOUND = "Listing not found.";
export const NOT_YOURS = "Only the listing agent, someone with a position over it at its brokerage, or MLS staff can change this listing.";

export const LEFT_BROKERAGE = "You are no longer with the brokerage that holds this listing. Its responsible broker, a manager there, or MLS staff can change it.";

export const canViewHistory = (actor: Actor) => actor.OsmlsRole === "staff";

/**
 * Checks that the actor may change this listing, and returns what to record
 * of how they came to. Listing agents change their own open listings, while
 * they are still with the brokerage that holds them. So does anyone with a
 * position that reaches the listing (access.ts, authorityOver), and the
 * position they acted by is recorded with the change. MLS staff may correct
 * any listing but must say why.
 */
export function authorizeChange(actor: Actor, listing: Property, correctionReason?: string | null) {
  if (actor.OsmlsRole === "staff") {
    const reason = correctionReason?.trim();
    if (!reason)
      throw new ListingError("A staff correction needs a reason.", {
        correctionReason: "Explain why this correction is being made.",
      });
    return { OsmlsStaffCorrection: true, OsmlsCorrectionReason: reason, ...AS_THEMSELF };
  }
  // A listing they may not see is, to them, not a listing: the answer is the one a key that is no listing's gets
  // (lockListing), so that trying to change one filed for another brokerage alone does not show that it is there.
  if (!seesListing(sightOf(actor), listing)) throw new ListingError(LISTING_NOT_FOUND);
  // Its own agent acts as its agent, whatever else they hold. Anyone else acts by a position of their own that reaches
  // it, or failing that as the assistant of its agent, and the record says which, and for whom.
  const position = isListingAgent(actor, listing) ? null : authorityOver(actor, listing);
  const assisting = isListingAgent(actor, listing) || position ? null : assistsWith(actor, listing);
  if (!isListingAgent(actor, listing) && position == null && assisting == null)
    throw new ListingError(listing.ListAgentKey === actor.MemberKey ? LEFT_BROKERAGE : NOT_YOURS);
  const capacity: Acting = assisting
    ? { OsmlsCapacity: "Assistant", OsmlsOnBehalfOfMemberKey: assisting.AgentKey, OsmlsOnBehalfOfMemberID: assisting.AgentMlsId }
    : { ...AS_THEMSELF, OsmlsCapacity: position };
  if (isTerminal(listing.StandardStatus as StandardStatus))
    throw new ListingError(
      `A listing that is ${listing.StandardStatus} can only be changed by MLS staff.`,
    );
  return { OsmlsStaffCorrection: false, OsmlsCorrectionReason: null, ...capacity };
}

/** In what capacity a change was made, and for whom where it was as an assistant. Written into history with the change. */
type Acting = { OsmlsCapacity: string | null; OsmlsOnBehalfOfMemberKey: string | null; OsmlsOnBehalfOfMemberID: string | null };
const AS_THEMSELF: Acting = { OsmlsCapacity: null, OsmlsOnBehalfOfMemberKey: null, OsmlsOnBehalfOfMemberID: null };

/**
 * Taken by every upload inside its transaction, before it writes its file. See
 * FILES_LOCK in src/lib/backup.ts: it is what keeps the sweep away from a file
 * whose record is still on its way.
 */
export async function holdFilesShared(tx: Tx): Promise<void> {
  await tx.execute(sql.raw(`select pg_advisory_xact_lock_shared(${FILES_LOCK})`));
  // A media folder that has been given to another database is swept by that database, which would
  // delete what this one puts in it. Nothing is written there.
  const owner = await mediaFolderOwner(mediaDir());
  if (owner === null) return;
  const [{ id }] = (await tx.execute(sql.raw(`select ${INSTALLATION_ID_SQL} as id`))).rows as { id: string }[];
  if (owner !== id) throw new ListingError("Files cannot be stored: the media folder belongs to another installation. Tell MLS staff.");
}

/**
 * The member a write is being made by, as they are now, read inside the
 * write's own transaction. A request is allowed when it begins on what the
 * member was then; this is what it is allowed on when it saves. A member
 * suspended in between saves nothing.
 *
 * The row is held shared until the write ends, so a suspension either
 * finished first, and is seen here, or waits until this write has finished.
 * It is taken before anything else the write locks.
 *
 * `refusal` is what a suspended member is told, where that is not the plain
 * statement: a document's existence is not confirmed to someone who may not
 * see it, suspended members included.
 */
/**
 * authorizeChange, and for a listing agent also that the listing's agreement
 * has not run out. An agreement's end takes effect at the end of its last day,
 * whether or not OSMLS has yet marked the listing Expired; from then nothing
 * about the listing is its agent's to change: not its fields, its photos or
 * its documents. MLS staff still can, as a correction with a reason.
 *
 * Everything is read through the transaction, so that it never waits for a
 * second connection.
 */
export async function authorizeChangeNow(tx: Tx, actor: Actor, listing: Property, correctionReason?: string | null, at: Date = new Date()) {
  const correction = authorizeChange(actor, listing, correctionReason);
  if (correction.OsmlsStaffCorrection) return correction;
  const [agreement] = await tx.select({ ExpirationDate: listingAgreement.ExpirationDate }).from(listingAgreement).where(eq(listingAgreement.ListingKey, listing.ListingKey));
  if (!agreement) return correction;
  const [{ timeZone }] = await tx.select({ timeZone: marketTimeSettings.TimeZone }).from(marketTimeSettings).orderBy(desc(marketTimeSettings.Version)).limit(1);
  if (expiresByRule(await latestExpirationSettings(tx), listing.StandardStatus, agreement.ExpirationDate, localDate(at, timeZone), timeZone)) throw new ListingError(agreementEnded(canViewExpiration(actor, listing) ? agreement.ExpirationDate : null));
  return correction;
}

export async function actingNow(tx: Tx, actor: Actor, refusal: () => Error = () => new ListingError("Your account is suspended. Nothing was saved.")): Promise<Actor> {
  const [now] = await tx
    .select({ MemberKey: member.MemberKey, MemberMlsId: member.MemberMlsId, OsmlsRole: member.OsmlsRole, OfficeKey: member.OfficeKey, MemberStatus: member.MemberStatus })
    .from(member)
    .where(eq(member.MemberKey, actor.MemberKey))
    .for("share");
  if (!now || now.MemberStatus !== "Active") throw refusal();
  return { ...now, OsmlsBrokerageKey: await brokerageKeyOf(tx, now.OfficeKey, true), OsmlsPositions: await positionsOf(tx, now.MemberKey, true), OsmlsAssists: await assistsOf(tx, now.MemberKey, true) };
}

/** The rules on who may change a status, as they stand now, read through the write's own transaction. Kept here, not imported from status-changes.ts, which imports this file. */
async function statusChangeRules(tx: Tx): Promise<StatusChangeRules> {
  const [row] = await tx.select({ Rules: statusChangeSettings.Rules }).from(statusChangeSettings).orderBy(desc(statusChangeSettings.Version)).limit(1);
  if (!row) throw new Error("There are no status-change settings. Run the database migrations.");
  return row.Rules as StatusChangeRules;
}

export async function lockListing(tx: Tx, listingKey: string): Promise<Property> {
  const [row] = await tx.select().from(property).where(eq(property.ListingKey, listingKey)).for("update");
  if (!row) throw new ListingError(LISTING_NOT_FOUND);
  return row;
}

/**
 * A new listing's fields, checked as the entry form checks them: the one validation, and the rule on how a listing may start.
 * `today` is the date in the MLS's own time zone (mlsDate): an agreement must end after it.
 * `alsoWrong` is what was found wrong with its described fields, reported together with the rest.
 */
export function validatedNewListing(raw: Record<string, unknown>, today: string, alsoWrong: FieldErrors = {}): ListingInput {
  const parsed = parseListingInput(raw);
  const errors: FieldErrors = parsed.ok ? { ...alsoWrong, ...datesInFuture(parsed.data, today) } : { ...alsoWrong, ...parsed.errors };
  // Said alongside whatever else is wrong with the fields, so that everything is reported at once.
  const status = parsed.ok ? parsed.data.StandardStatus : raw.StandardStatus;
  if ((STANDARD_STATUSES as readonly unknown[]).includes(status) && !INITIAL_STATUSES.includes(status as StandardStatus)) {
    errors.StandardStatus = `A new listing must start as ${INITIAL_STATUSES.join(" or ")}.`;
  }
  // Every new listing says when its agreement ends, and that has not happened yet.
  const expires = parsed.ok ? parsed.data.ExpirationDate : undefined;
  if (raw.ExpirationDate == null || String(raw.ExpirationDate).trim() === "") errors.ExpirationDate ??= "Enter the date the listing agreement expires.";
  else if (expires != null && expires <= today) errors.ExpirationDate ??= "Expiration date must be in the future.";
  if (!parsed.ok || Object.keys(errors).length > 0) throw new ListingError("Some fields need attention.", errors);
  return parsed.data;
}

/** Answers to described fields, checked one by one and then against each other. */
export function checkedAnswers(definitions: readonly FieldDefinition[], propertyType: string, raw: Record<string, unknown>, current?: { propertyType: string; answers: Answers }) {
  const { answers, errors } = checkAnswers(definitions, propertyType, raw, current);
  const typed = raw.BathroomsTotalInteger;
  const total = typed == null || String(typed).trim() === "" || !Number.isFinite(Number(typed)) ? null : Number(typed);
  const asked = new Set(fieldsFor(definitions, propertyType).map((d) => d.name));
  // Only once each answer makes sense by itself.
  return { answers, errors: Object.keys(errors).length ? errors : relationErrors(answers, total, (name) => asked.has(name)) };
}

const squashed = (v: string | null | undefined) => (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * What identifies a property for the purpose of taking turns: its parcel with
 * the county and state that issued it, and its street address. Coarser than
 * the matching in src/lib/market-time.ts on purpose (a unit is ignored), so
 * that anything that could be the same property shares a turn.
 */
export function propertyTurnKeys(input: Pick<ListingInput, "ParcelNumber" | "CountyOrParish" | "StateOrProvince" | "StreetNumber" | "StreetName" | "City" | "PostalCode">): string[] {
  const keys = [`address:${[input.StreetNumber, input.StreetName, input.City, input.StateOrProvince, input.PostalCode].map(squashed).join("|")}`];
  const parcel = (input.ParcelNumber ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (parcel && squashed(input.CountyOrParish) && squashed(input.StateOrProvince)) {
    keys.push(`parcel:${parcel}|${squashed(input.CountyOrParish)}|${squashed(input.StateOrProvince)}`);
  }
  return keys;
}

/**
 * Takes the turn for every property named, held to the end of the transaction.
 * Every creation of a listing takes it first, whether from the entry form or
 * from an import, so an import that checks for an existing listing of a
 * property cannot have one arrive between its check and its write. The locks
 * are taken in one order however they are asked for, so two transactions
 * cannot each hold what the other wants.
 */
export const takePropertyTurns = (tx: Tx, keys: readonly string[]) =>
  tx.execute(sql`
    select pg_advisory_xact_lock(1330860364, turn.key)
    from (select distinct hashtext(k) as key from unnest(${sql.param([...keys])}::text[]) as k order by 1) as turn`);

/** Where a listing that was not typed into the entry form came from. Recorded with its first history entry. */
export type ListingOrigin = { note: string };

/**
 * Creates a listing and its first history entry, inside the transaction it is
 * given. This is the one place a listing is created. The listing agent and the
 * member who acted are separate: for the entry form they are the same agent;
 * for an import the agent is the one a row names and the actor is the staff
 * member importing. The caller has validated the fields with
 * validatedNewListing and taken the property's turn.
 */
/**
 * A listing's fields as columns of the listing. Two things asked on the form
 * are not: the buyer's agent's member ID, which is a question, and the date the
 * agreement ends, which is kept apart (OsmlsListingAgreement).
 *
 * Who sees the listing is the seller's instruction and always has an answer.
 * Where the form did not say, it stays as the listing has it; a new listing is
 * seen by everyone, address shown.
 */
function asColumns(input: ListingInput, current?: Pick<Property, "OsmlsSeenBy" | "InternetAddressDisplayYN">) {
  const { BuyerAgentMemberId: _id, ExpirationDate: _expires, OsmlsSellerSignedInstruction: _signed, ...columns } = input;
  void [_id, _expires, _signed];
  return {
    ...columns,
    OsmlsSeenBy: (input.OsmlsSeenBy ?? current?.OsmlsSeenBy ?? "Everyone") as SeenBy,
    InternetAddressDisplayYN: input.InternetAddressDisplayYN ?? current?.InternetAddressDisplayYN ?? true,
  };
}

export const NOT_TAKEN_HERE = "This MLS does not take listings filed for the listing brokerage only.";
export const CONFIRM_SELLER_SIGNED = "Confirm that the seller has signed the instruction to keep this listing to the listing brokerage only.";

/** Whether this MLS takes listings filed for their brokerage alone, as its setting stands now. */
export async function brokerageOnlyAllowed(reader: Pick<typeof db, "select"> = db): Promise<boolean> {
  const [row] = await reader.select().from(visibilitySettings).orderBy(desc(visibilitySettings.Version)).limit(1);
  if (!row) throw new Error("There are no listing visibility settings. Run the database migrations.");
  return row.BrokerageOnlyAllowed;
}

/**
 * Refuses a listing being filed for its brokerage alone where this MLS does not
 * take such listings, or without the seller's signed instruction being
 * confirmed. Asked when a listing is made that way and when one is changed to
 * it, by anyone, MLS staff included. One already filed so is left as it is.
 */
async function checkFiledInConfidence(tx: Tx, input: Pick<ListingInput, "OsmlsSeenBy" | "OsmlsSellerSignedInstruction">, current?: Pick<Property, "OsmlsSeenBy">): Promise<void> {
  if (input.OsmlsSeenBy !== BROKERAGE_ONLY || current?.OsmlsSeenBy === BROKERAGE_ONLY) return;
  if (!(await brokerageOnlyAllowed(tx))) throw new ListingError("Some fields need attention.", { OsmlsSeenBy: NOT_TAKEN_HERE });
  if (!input.OsmlsSellerSignedInstruction) throw new ListingError("Some fields need attention.", { OsmlsSellerSignedInstruction: CONFIRM_SELLER_SIGNED });
}

/**
 * Who sees a listing is changed only by someone looking at how it stands. A
 * save that would change either of the seller's instructions must say what the
 * form showed when it was opened (OsmlsSeenByWas, InternetAddressDisplayYNWas),
 * and that must be how the listing stands now. Otherwise nothing is saved and
 * they look again.
 *
 * Without this, a form opened while a listing was public, and saved for some
 * other reason after someone had filed the listing in confidence, would put it
 * back before the public without anyone having meant to. A form that does not
 * say what it showed cannot change who sees a listing at all.
 */
function checkDisplayAsOpened(raw: Record<string, unknown>, input: Pick<ListingInput, "OsmlsSeenBy" | "InternetAddressDisplayYN">, current: Pick<Property, "OsmlsSeenBy" | "InternetAddressDisplayYN">): void {
  const yesNo = (v: boolean) => (v ? "yes" : "no");
  const showed = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const address = showed(raw.InternetAddressDisplayYNWas).toLowerCase();
  const stale = {
    ...(input.OsmlsSeenBy != null && input.OsmlsSeenBy !== current.OsmlsSeenBy && showed(raw.OsmlsSeenByWas) !== current.OsmlsSeenBy
      ? { OsmlsSeenBy: `Who sees this listing was changed after this form was opened: it is now "${current.OsmlsSeenBy}". Nothing was saved. Open the listing again and make your change there.` }
      : {}),
    ...(input.InternetAddressDisplayYN != null && input.InternetAddressDisplayYN !== current.InternetAddressDisplayYN && (address === "true" ? "yes" : address === "false" ? "no" : address) !== yesNo(current.InternetAddressDisplayYN)
      ? { InternetAddressDisplayYN: `Whether the address is shown publicly was changed after this form was opened: it is now "${current.InternetAddressDisplayYN ? "Yes" : "No"}". Nothing was saved. Open the listing again and make your change there.` }
      : {}),
  };
  if (Object.keys(stale).length > 0) throw new ListingError("Some fields need attention.", stale);
}

/** The date a listing's agreement ends, or null where none was recorded. Confidential: ask canViewExpiration first. */
export async function expirationFor(reader: Pick<typeof db, "select">, listingKey: string): Promise<string | null> {
  const [row] = await reader.select({ ExpirationDate: listingAgreement.ExpirationDate }).from(listingAgreement).where(eq(listingAgreement.ListingKey, listingKey));
  return row?.ExpirationDate ?? null;
}

type BuyerSide = Pick<Property, "OsmlsBuyerRepresentation" | "BuyerAgentKey" | "BuyerOfficeKey" | "BuyerAgentFullName" | "BuyerOfficeName">;
const NO_BUYER_SIDE: BuyerSide = { OsmlsBuyerRepresentation: null, BuyerAgentKey: null, BuyerOfficeKey: null, BuyerAgentFullName: null, BuyerOfficeName: null };

/**
 * The buyer's side of a sale, as it is to be stored.
 *
 * A listing being closed must say who represented the buyer. One closed before
 * that was asked may stay as it is, with nothing recorded, but once it has an
 * answer it keeps one. An agent of this MLS is recorded with the office they
 * are in now, and both stay as recorded if the same agent is named again later:
 * the sale does not follow them to another office, and stays good whatever has
 * become of them since, including if they are no longer an agent.
 */
async function buyerSideOf(tx: Tx, current: Property, input: ListingInput): Promise<BuyerSide> {
  if (input.StandardStatus !== "Closed") return NO_BUYER_SIDE;
  const refuse = (field: string, message: string): never => {
    throw new ListingError("Some fields need attention.", { [field]: message });
  };
  const who = input.OsmlsBuyerRepresentation ?? null;
  if (who == null) {
    if (current.StandardStatus === "Closed" && current.OsmlsBuyerRepresentation == null) return NO_BUYER_SIDE;
    return refuse("OsmlsBuyerRepresentation", "A closed listing needs to say who represented the buyer.");
  }
  if (who === "No agent") return { ...NO_BUYER_SIDE, OsmlsBuyerRepresentation: who };
  if (who === "Agent outside this MLS")
    return { ...NO_BUYER_SIDE, OsmlsBuyerRepresentation: who, BuyerAgentFullName: input.BuyerAgentFullName ?? null, BuyerOfficeName: input.BuyerOfficeName ?? null };
  const [named] = await tx
    .select({ MemberKey: member.MemberKey, MemberFullName: member.MemberFullName, OsmlsRole: member.OsmlsRole, OfficeKey: member.OfficeKey, OfficeName: office.OfficeName })
    .from(member)
    .leftJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(eq(member.MemberMlsId, input.BuyerAgentMemberId ?? ""));
  // The agent already recorded, named again: the sale is left as it was recorded, whatever they are now.
  if (named && current.OsmlsBuyerRepresentation === who && current.BuyerAgentKey === named.MemberKey) {
    const { OsmlsBuyerRepresentation, BuyerAgentKey, BuyerOfficeKey, BuyerAgentFullName, BuyerOfficeName } = current;
    return { OsmlsBuyerRepresentation, BuyerAgentKey, BuyerOfficeKey, BuyerAgentFullName, BuyerOfficeName };
  }
  const agent = named?.OsmlsRole === "agent" ? named : undefined;
  if (!agent) return refuse("BuyerAgentMemberId", "No agent of this MLS has that member ID. Choose one from the list.");
  if (!agent.OfficeKey || !agent.OfficeName) return refuse("BuyerAgentMemberId", "That agent is not in an office.");
  return { OsmlsBuyerRepresentation: who, BuyerAgentKey: agent.MemberKey, BuyerOfficeKey: agent.OfficeKey, BuyerAgentFullName: agent.MemberFullName, BuyerOfficeName: agent.OfficeName };
}

export async function createListingIn(
  tx: Tx,
  made: {
    input: ListingInput;
    /** Answers to described fields, from checkAnswers. An import has none. */
    answers?: Answers;
    listingAgent: Pick<Member, "MemberKey" | "OfficeKey">;
    actor: Pick<Member, "MemberKey" | "MemberMlsId">;
    now: Date;
    /** The calendar date of `now` in the MLS time zone. */
    today: string;
    origin?: ListingOrigin;
    /** The brokerage that will hold it, where that was settled beforehand, as a review settles it. Otherwise the office's. */
    heldBy?: string;
  },
): Promise<Property> {
  const { answers = {}, listingAgent, actor, now, today, origin } = made;
  // A listing does not begin closed, so it begins with no buyer's side.
  const input = asColumns(made.input);
  if (!listingAgent.OfficeKey) throw new ListingError("Only agents can enter listings.");
  await checkFiledInConfidence(tx, made.input);
  const [created] = await tx
    .insert(property)
    .values({
      ...input,
      OsmlsLocalFields: answers,
      OriginalListPrice: input.ListPrice,
      UnparsedAddress: unparsedAddress(input),
      OnMarketDate: input.StandardStatus === "Active" ? today : null,
      ListAgentKey: listingAgent.MemberKey,
      ListOfficeKey: listingAgent.OfficeKey,
      ...(made.heldBy ? { OsmlsBrokerageKey: made.heldBy } : {}),
      OriginalEntryTimestamp: now,
      ModificationTimestamp: now,
      StatusChangeTimestamp: now,
    })
    .returning();
  const expires = made.input.ExpirationDate;
  if (!expires) throw new ListingError("Some fields need attention.", { ExpirationDate: "Enter the date the listing agreement expires." });
  await tx.insert(listingAgreement).values({ ListingKey: created.ListingKey, ExpirationDate: expires, ModificationTimestamp: now });
  const by = { ResourceRecordKey: created.ListingKey, ResourceRecordID: created.ListingId, ClassName: created.PropertyType, ChangedByMemberKey: actor.MemberKey, ChangedByMemberID: actor.MemberMlsId, ModificationTimestamp: now };
  await tx.insert(historyTransactional).values([
    { ...by, FieldName: "StandardStatus", PreviousValue: null, NewValue: created.StandardStatus, ChangeType: "New Listing", OsmlsCorrectionReason: origin?.note ?? null },
    // The date first given stays on record here, whatever it is extended to later.
    { ...by, FieldName: "ExpirationDate", PreviousValue: null, NewValue: expires, ChangeType: null },
  ]);
  return created;
}

/** A listing entered by its agent. */
export async function createListing(
  actor: Actor,
  raw: Record<string, unknown>,
  when: ChangeTime = {},
): Promise<Property> {
  const now = when.at ?? new Date();
  if (actor.OsmlsRole !== "agent" || !actor.OfficeKey)
    throw new ListingError("Only agents can enter listings.");
  const { answers, errors } = checkedAnswers(await listFieldDefinitions(), String(raw.PropertyType), raw);
  // Read before the transaction, so the transaction never waits for a second connection.
  const today = await mlsDate(now);
  const input = validatedNewListing(raw, today, errors);

  return db.transaction(async (tx) => {

    actor = await actingNow(tx, actor);
    // Their role or office may have changed since the request began, too.
    if (actor.OsmlsRole !== "agent" || !actor.OfficeKey) throw new ListingError("Only agents can enter listings.");
    await takePropertyTurns(tx, propertyTurnKeys(input));
    return createListingIn(tx, { input, answers, listingAgent: actor, actor, now, today });
  });
}

/**
 * Applies an edit and writes one history row per changed field, in the same
 * transaction. Returns the listing and how many fields changed.
 */
export async function updateListing(
  actor: Actor,
  listingKey: string,
  raw: Record<string, unknown>,
  correctionReason?: string | null,
  when: ChangeTime = {},
): Promise<{ listing: Property; changedFields: string[] }> {
  const parsed = parseListingInput(raw);
  const settings = await currentSettings();
  const definitions = await listFieldDefinitions();

  return db.transaction(async (tx) => {

    actor = await actingNow(tx, actor);
    const current = await lockListing(tx, listingKey);
    const correction = authorizeChange(actor, current, correctionReason);
    // Checked against the listing as it is now, under its lock: an answer that has not changed is not checked again.
    const answersBefore = answersOf(current);
    const propertyType = (PROPERTY_TYPES as readonly unknown[]).includes(raw.PropertyType) ? (raw.PropertyType as PropertyType) : current.PropertyType;
    const { answers, errors } = checkedAnswers(definitions, propertyType, raw, { propertyType: current.PropertyType, answers: answersBefore });
    // The MLS's own date, as of when the change is taken to have happened.
    const today = localDate(when.at ?? new Date(), settings.timeZone);
    const late = parsed.ok ? datesInFuture(parsed.data, today) : {};
    if (!parsed.ok || Object.keys(errors).length > 0 || Object.keys(late).length > 0)
      throw new ListingError("Some fields need attention.", { ...errors, ...late, ...(parsed.ok ? {} : parsed.errors) });
    const input = asColumns(parsed.data, current);
    checkDisplayAsOpened(raw, parsed.data, current);
    await checkFiledInConfidence(tx, parsed.data, current);
    const buyer = await buyerSideOf(tx, current, parsed.data);
    // What is recorded, so that history compares like with like: for an agent of this MLS, their name and office as stored.
    Object.assign(input, { OsmlsBuyerRepresentation: buyer.OsmlsBuyerRepresentation, BuyerAgentFullName: buyer.BuyerAgentFullName, BuyerOfficeName: buyer.BuyerOfficeName });
    // Land is not asked for these, so its form does not send them. What such a listing already recorded stays, zeros included.
    if (!hasRooms(input.PropertyType) && input.PropertyType === current.PropertyType)
      for (const f of ["BedroomsTotal", "BathroomsTotalInteger"] as const) if (raw[f] === undefined) input[f] = current[f];
    const from = current.StandardStatus as StandardStatus;
    const to = input.StandardStatus;

    // Who may make this change of status is the MLS's setting, as it stands now. A staff correction is not limited by it.
    if (!correction.OsmlsStaffCorrection && from !== to) {
      const level = whoMayChange(await statusChangeRules(tx), from, to);
      if (level === "Staff") throw new ListingError("Some fields need attention.", { StandardStatus: `A listing cannot go from ${from} to ${to}. Only MLS staff can make that change.` });
      if (level === "Office") {
        if (!managesListing(actor, current))
          throw new ListingError("Some fields need attention.", { StandardStatus: `Only the responsible broker or a manager can change a listing from ${from} to ${to}.` });
        // Made by that position, and recorded so, even by someone who is also the listing's agent.
        Object.assign(correction, AS_THEMSELF, { OsmlsCapacity: authorityOver(actor, current) });
      }
    }

    const changed = [
      ...TRACKED_FIELDS.filter((f) => asText(current[f]) !== asText(input[f])).map((f) => ({ field: f as string, previous: asText(current[f]), next: asText(input[f]) })),
      ...changedAnswers(answersBefore, answers).map((f) => ({ field: f, previous: answerAsText(answersBefore[f]), next: answerAsText(answers[f]) })),
      // Who the buyer's agent and office are, apart from what they are called: two agents can share a name and an office.
      ...(["BuyerAgentKey", "BuyerOfficeKey"] as const).filter((f) => current[f] !== buyer[f]).map((f) => ({ field: f as string, previous: current[f], next: buyer[f] })),
    ];

    // The date the agreement ends. Left blank it stays as it is: it can be changed, never removed.
    const [agreement] = await tx.select().from(listingAgreement).where(eq(listingAgreement.ListingKey, listingKey)).for("update");
    const expiresBefore = agreement?.ExpirationDate ?? null;
    // The date is not theirs to change who are not shown it: an administrator works on the listing without it.
    const seesDate = correction.OsmlsStaffCorrection || canViewExpiration(actor, current);
    if (!seesDate && parsed.data.ExpirationDate)
      throw new ListingError("Some fields need attention.", { ExpirationDate: "Only the listing agent, the responsible broker or a manager, or MLS staff can change the expiration date." });
    const expires = parsed.data.ExpirationDate ?? expiresBefore;
    const rules = await latestExpirationSettings(tx);
    // An agreement that has run out takes effect at the end of its last day, whether or not OSMLS has yet marked the
    // listing Expired. From then its agent cannot change it as an open listing; MLS staff still can, as a correction.
    if (!correction.OsmlsStaffCorrection && expiresBefore != null && expiresByRule(rules, from, expiresBefore, today, settings.timeZone))
      throw new ListingError(agreementEnded(seesDate ? expiresBefore : null));
    if (expires !== expiresBefore && expires != null) {
      if (!correction.OsmlsStaffCorrection) {
        // The agent extends an agreement. Ending it sooner, or any other exception, is for MLS staff, with a reason.
        if (expiresBefore != null && expires < expiresBefore)
          throw new ListingError("Some fields need attention.", { ExpirationDate: "Only MLS staff can move the expiration date earlier." });
        if (expires <= today) throw new ListingError("Some fields need attention.", { ExpirationDate: "Expiration date must be in the future." });
      }
      changed.push({ field: "ExpirationDate", previous: expiresBefore, next: expires });
    }
    // A listing does not go to a status it would at once expire from. Whoever is acting extends the agreement first.
    if (from !== to && expires != null && timeIsUp(rules, to, expires, today))
      throw new ListingError("Some fields need attention.", seesDate
        ? { ExpirationDate: `The listing agreement ended on ${expires}. Extend it before the listing goes to ${to}.` }
        : { StandardStatus: `The listing agreement has ended, so the listing cannot go to ${to}. Its agent, the responsible broker or a manager can extend it.` });
    // The two dates as they will stand, whichever was changed: one kept from before is checked against the other all the same.
    if (expires != null && expires <= input.ListingContractDate)
      throw new ListingError("Some fields need attention.", {
        [parsed.data.ExpirationDate ? "ExpirationDate" : "ListingContractDate"]: parsed.data.ExpirationDate
          ? "Expiration date must be after the listing contract date."
          : seesDate
            ? `The listing contract date must be before the date the agreement expires, ${expires}. Change that date as well.`
            : "The listing contract date must be before the date the agreement expires.",
      });
    if (changed.length === 0) return { listing: current, changedFields: [] };

    const now = when.at ?? new Date();
    if (expires !== expiresBefore && expires != null)
      await tx
        .insert(listingAgreement)
        .values({ ListingKey: listingKey, ExpirationDate: expires, ModificationTimestamp: now })
        .onConflictDoUpdate({ target: listingAgreement.ListingKey, set: { ExpirationDate: expires, ModificationTimestamp: now } });
    const statusChanged = from !== to;
    const priceChanged = current.ListPrice !== input.ListPrice;

    const [updated] = await tx
      .update(property)
      .set({
        ...input,
        ...buyer,
        OsmlsLocalFields: answers,
        UnparsedAddress: unparsedAddress(input),
        OnMarketDate: current.OnMarketDate ?? (to === "Active" ? localDate(now, settings.timeZone) : null),
        ModificationTimestamp: now,
        ...(statusChanged ? { StatusChangeTimestamp: now } : {}),
        ...(priceChanged ? { PriceChangeTimestamp: now } : {}),
      })
      .where(eq(property.ListingKey, listingKey))
      .returning();

    await tx.insert(historyTransactional).values(
      changed.map(({ field, previous, next }) => ({
        ResourceRecordKey: updated.ListingKey,
        ResourceRecordID: updated.ListingId,
        ClassName: updated.PropertyType,
        FieldName: field,
        PreviousValue: previous,
        NewValue: next,
        ChangeType:
          field === "StandardStatus"
            ? changeTypeForStatus(from, to)
            : field === "ListPrice"
              ? "Price Change"
              : field === "ExpirationDate" && previous != null && next != null && next > previous
                ? "Agreement Extended"
                : null,
        ChangedByMemberKey: actor.MemberKey,
        ChangedByMemberID: actor.MemberMlsId,
        ModificationTimestamp: now,
        ...correction,
      })),
    );
    return { listing: updated, changedFields: changed.map((c) => c.field) };
  });
}

const originalPrice = money("Original list price");

/**
 * Corrects the price a listing was first entered at, where that was entered
 * wrongly. MLS staff only, with a reason, in any status.
 *
 * It is a correction of a fact, not a change of price: the list price and the
 * time the price last changed are left alone, and the history row is not a
 * price change, so nobody is told the price moved (activity.ts reads only
 * ListPrice and status rows).
 */
export async function correctOriginalListPrice(actor: Actor, listingKey: string, value: unknown, correctionReason: unknown): Promise<Property> {
  if (!isKey(listingKey)) throw new ListingError(LISTING_NOT_FOUND);
  const parsed = originalPrice.safeParse(typeof value === "string" ? value.replace(/[$,\s]/g, "") : value);
  const reason = typeof correctionReason === "string" ? correctionReason.trim() : "";
  const errors: FieldErrors = {
    ...(parsed.success ? {} : { OriginalListPrice: parsed.error.issues[0].message }),
    ...(reason ? {} : { correctionReason: "Explain why this correction is being made." }),
  };
  return db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    if (actor.OsmlsRole !== "staff") throw new ListingError("Only MLS staff can correct the original list price.");
    if (!parsed.success || !reason) throw new ListingError("Some fields need attention.", errors);
    const current = await lockListing(tx, listingKey);
    if (current.OriginalListPrice === parsed.data) return current;
    const now = new Date();
    const [updated] = await tx.update(property).set({ OriginalListPrice: parsed.data, ModificationTimestamp: now }).where(eq(property.ListingKey, listingKey)).returning();
    await tx.insert(historyTransactional).values({
      ResourceRecordKey: updated.ListingKey,
      ResourceRecordID: updated.ListingId,
      ClassName: updated.PropertyType,
      FieldName: "OriginalListPrice",
      PreviousValue: asText(current.OriginalListPrice),
      NewValue: asText(updated.OriginalListPrice),
      ChangeType: "Original Price Correction",
      ChangedByMemberKey: actor.MemberKey,
      ChangedByMemberID: actor.MemberMlsId,
      ModificationTimestamp: now,
      OsmlsStaffCorrection: true,
      OsmlsCorrectionReason: reason,
    });
    return updated;
  });
}

// ---- Photos ----

export const isKey = (key: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key);

/** Identify an image by its leading bytes rather than trusting the browser. */
export function sniffImageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  const b = bytes;
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (
    b.length > 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  )
    return { mime: "image/webp", ext: "webp" };
  return null;
}

/** What is wrong with a photo its sender says it has already sent, when it is not theirs to say so. */
export const photoNotAdded = () => new ListingError("That photo could not be added. Choose it again.");

/**
 * Stores a photo's file and, in the same transaction, the record of it that
 * `record` makes. The file is removed again if there is no record of it: because
 * the photo was refused, or because it was already there under another file.
 */
export async function storePhoto<T extends { OsmlsStoragePath: string }>(
  actor: Actor,
  photoKey: string,
  bytes: Uint8Array,
  record: (tx: Tx, actor: Actor, file: { MediaType: string; OsmlsStoragePath: string }) => Promise<T>,
): Promise<T> {
  if (!isKey(photoKey)) throw photoNotAdded();
  if (bytes.length === 0) throw new ListingError("Choose a photo to upload.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new ListingError("That photo is larger than 8 MB.");
  const type = sniffImageType(bytes);
  if (!type) throw new ListingError("Photos must be JPEG, PNG, or WebP images.");

  const fileName = `${randomUUID()}.${type.ext}`;
  const discard = () => unlink(path.join(mediaDir(), fileName)).catch(() => {});
  try {
    const photo = await db.transaction(async (tx) => {
      const now = await actingNow(tx, actor);
      // Held until the record is committed, so the sweep never mistakes this file for one nothing refers to.
      await holdFilesShared(tx);
      await mkdir(mediaDir(), { recursive: true });
      await writeFile(path.join(mediaDir(), fileName), bytes);
      return record(tx, now, { MediaType: type.mime, OsmlsStoragePath: fileName });
    });
    if (photo.OsmlsStoragePath !== fileName) await discard();
    return photo;
  } catch (err) {
    await discard();
    throw err;
  }
}

/**
 * Adds a photo. `mediaKey` is the key its sender gave it, if any: sent again
 * because the first answer was lost, the photo already there is the answer, and
 * it is not added twice.
 */
export async function addPhoto(actor: Actor, listingKey: string, bytes: Uint8Array, correctionReason?: string | null, mediaKey: string = randomUUID()) {
  return storePhoto(actor, mediaKey, bytes, async (tx, actor, file) => {
    const listing = await lockListing(tx, listingKey);
    const correction = await authorizeChangeNow(tx, actor, listing, correctionReason);
    const [already] = await tx.select().from(media).where(eq(media.MediaKey, mediaKey));
    if (already) {
      if (already.ResourceRecordKey === listingKey && already.MediaCategory === "Photo") return already;
      throw photoNotAdded();
    }
    const existing = await tx
      .select({ Order: media.Order })
      .from(media)
      .where(and(eq(media.ResourceRecordKey, listingKey), eq(media.MediaCategory, "Photo")));
    if (existing.length >= MAX_PHOTOS_PER_LISTING) throw new ListingError(`A listing can have at most ${MAX_PHOTOS_PER_LISTING} photos.`);
    const order = Math.max(0, ...existing.map((m) => m.Order)) + 1;
    const [created] = await tx.insert(media).values({ MediaKey: mediaKey, ResourceRecordKey: listingKey, Order: order, ...file }).returning();
    await tx.insert(historyTransactional).values({
      ResourceRecordKey: listing.ListingKey,
      ResourceRecordID: listing.ListingId,
      ClassName: listing.PropertyType,
      FieldName: "Media",
      PreviousValue: null,
      NewValue: `Photo ${order} added`,
      ChangedByMemberKey: actor.MemberKey,
      ChangedByMemberID: actor.MemberMlsId,
      ...correction,
    });
    await tx.update(property).set({ ModificationTimestamp: new Date() }).where(eq(property.ListingKey, listingKey));
    return created;
  });
}

export async function removePhoto(actor: Actor, mediaKey: string, correctionReason?: string | null) {
  const removed = await db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    const isThisPhoto = and(eq(media.MediaKey, mediaKey), eq(media.MediaCategory, "Photo"));
    // An unlocked look, only to learn which listing to lock.
    const [pointer] = await tx.select({ listingKey: media.ResourceRecordKey }).from(media).where(isThisPhoto);
    if (!pointer) throw new ListingError("Photo not found.");
    const listing = await lockListing(tx, pointer.listingKey);
    // Read the photo once the lock is held, so an overlapping removal is seen.
    const [photo] = await tx.select().from(media).where(isThisPhoto).for("update");
    // A photo of a listing they may not see answers as a photo that is not there.
    if (!photo || !seesListing(sightOf(actor), listing)) throw new ListingError("Photo not found.");
    const correction = await authorizeChangeNow(tx, actor, listing, correctionReason);
    await tx.delete(media).where(eq(media.MediaKey, mediaKey));
    await tx.insert(historyTransactional).values({
      ResourceRecordKey: listing.ListingKey,
      ResourceRecordID: listing.ListingId,
      ClassName: listing.PropertyType,
      FieldName: "Media",
      PreviousValue: `Photo ${photo.Order}`,
      NewValue: null,
      ChangedByMemberKey: actor.MemberKey,
      ChangedByMemberID: actor.MemberMlsId,
      ...correction,
    });
    await tx.update(property).set({ ModificationTimestamp: new Date() }).where(eq(property.ListingKey, listing.ListingKey));
    return photo;
  });
  // The photo's file is not deleted here. A backup being taken may refer to it;
  // files no record refers to are deleted by the sweep in src/lib/backup.ts.
  return removed;
}

/** Told when the order a page was arranging is not the one there now. */
const ARRANGED_ELSEWHERE = "The photos were put in another order on another page or device. Save to keep the order shown here, or Undo to see the other one.";

/**
 * Whether photos can be put in this order, and whether that changes anything.
 * `keys` must name every photo there is, once. `was` is every order the page
 * could have left them in: the one it showed, and any it has sent with no reply.
 */
export function canReorder(current: readonly string[], keys: readonly string[], was: readonly (readonly string[])[]): boolean {
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k, i) => k === b[i]);
  if (keys.length !== current.length || new Set(keys).size !== current.length || !keys.every((k) => current.includes(k)))
    throw new ListingError("The photos have changed since this page was opened. Check the order and save again.");
  if (same(keys, current)) return false;
  if (!was.some((w) => same(w, current))) throw new ListingError(ARRANGED_ELSEWHERE);
  return true;
}

/**
 * Puts a listing's photos in the order given, the first being the main one. All
 * of them are named, as they were on the page that was arranged: if a photo has
 * been added, removed or moved since, nothing is changed and the member is told.
 */
export async function orderPhotos(actor: Actor, listingKey: string, mediaKeys: readonly string[], was: readonly (readonly string[])[], correctionReason?: string | null): Promise<{ changed: boolean }> {
  return db.transaction(async (tx) => {
    actor = await actingNow(tx, actor);
    const listing = await lockListing(tx, listingKey);
    const correction = await authorizeChangeNow(tx, actor, listing, correctionReason);
    const photos = await tx
      .select({ MediaKey: media.MediaKey, Order: media.Order })
      .from(media)
      .where(and(eq(media.ResourceRecordKey, listingKey), eq(media.MediaCategory, "Photo")))
      .orderBy(asc(media.Order));
    const orderOf = new Map(photos.map((p) => [p.MediaKey, p.Order]));
    if (!canReorder(photos.map((p) => p.MediaKey), mediaKeys, was)) return { changed: false };

    const now = new Date();
    for (const [i, key] of mediaKeys.entries()) {
      // Only a photo that moved has changed, for whoever is following the data feed.
      if (orderOf.get(key) !== i + 1) await tx.update(media).set({ Order: i + 1, ModificationTimestamp: now }).where(eq(media.MediaKey, key));
    }
    const numbers = (keys: readonly string[]) => keys.map((k) => orderOf.get(k)).join(", ");
    await tx.insert(historyTransactional).values({
      ResourceRecordKey: listing.ListingKey,
      ResourceRecordID: listing.ListingId,
      ClassName: listing.PropertyType,
      FieldName: "Media",
      // Both by the numbers the photos had before, so the two can be compared.
      PreviousValue: `Photo order ${numbers(photos.map((p) => p.MediaKey))}`,
      NewValue: `Photo order ${numbers(mediaKeys)}`,
      ChangedByMemberKey: actor.MemberKey,
      ChangedByMemberID: actor.MemberMlsId,
      ModificationTimestamp: now,
      ...correction,
    });
    await tx.update(property).set({ ModificationTimestamp: now }).where(eq(property.ListingKey, listingKey));
    return { changed: true };
  });
}

// ---- Reading ----

/** How far back a search for recent sales can look, counting the day it is run. The words are a PostgreSQL interval. */
export const CLOSED_WITHIN = { "30d": "30 days", "90d": "90 days", "6m": "6 months", "12m": "12 months" } as const;
export type ClosedWithin = keyof typeof CLOSED_WITHIN;

export type SearchFilters = {
  /** Words that must each begin a word of the address or listing number. */
  text?: string;
  listingId?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  minPrice?: number;
  maxPrice?: number;
  minBeds?: number;
  maxBeds?: number;
  minBaths?: number;
  maxBaths?: number;
  minLivingArea?: number;
  maxLivingArea?: number;
  minLotSizeAcres?: number;
  maxLotSizeAcres?: number;
  minYearBuilt?: number;
  maxYearBuilt?: number;
  statuses?: StandardStatus[];
  propertyTypes?: PropertyType[];
  /** What is asked of described fields. A listing that never answered one does not match. */
  fields?: FieldCriteria;
  /** Reported association fees by the month, however often each is paid. Unknown is not a match. */
  minMonthlyDues?: number;
  maxMonthlyDues?: number;
  listAgentKey?: string;
  /** Limit results to listings whose pin is inside this map area. */
  bounds?: MapBounds;
  /** Close dates are YYYY-MM-DD and inclusive. They only ever match closed listings. */
  closedFrom?: string;
  closedTo?: string;
  /** Closed in the period that ends today, whatever day that is when the search is run. */
  closedWithin?: ClosedWithin;
  minClosePrice?: number;
  maxClosePrice?: number;
  sort?: SearchSort;
  /**
   * Whose search it is, as what they may see of listings filed for a brokerage
   * alone (access.ts, sightOf). Not optional: there is no search that is no
   * one's, and one that forgot to say would show such listings to everyone.
   */
  seenAs: Sight;
};

/**
 * The one condition that keeps a listing filed for its brokerage alone from
 * everyone else. Every reading of listings for a member carries it: a search
 * carries it among its own conditions, so the list, the map, the counts, saved
 * searches and alerts all do; the other readings add it themselves.
 */
export const seenBy = (sight: Sight): SQL =>
  sight.everything
    ? sql`true`
    : sight.brokerageKey != null
      ? sql`(${property.OsmlsSeenBy} <> ${BROKERAGE_ONLY} or ${property.OsmlsBrokerageKey} = ${sight.brokerageKey})`
      : sql`${property.OsmlsSeenBy} <> ${BROKERAGE_ONLY}`;

export const SEARCH_SORTS = {
  changed: "Recently changed",
  price_high: "List price, high to low",
  price_low: "List price, low to high",
  closed_recent: "Close date, most recent first",
  dom_low: "Days on market, fewest first",
  dom_high: "Days on market, most first",
} as const;
export type SearchSort = keyof typeof SEARCH_SORTS;

const isIsoDate = (s: string | undefined): s is string => isCalendarDate(s);

export type MapBounds = { west: number; south: number; east: number; north: number };

/**
 * Reads "west,south,east,north" from a URL. Returns undefined unless it is four
 * sensible numbers. Areas that cross the 180th meridian are not supported.
 */
export function parseBounds(value: string | undefined): MapBounds | undefined {
  const parts = value?.split(",").map(Number);
  if (!parts || parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return undefined;
  const [west, south, east, north] = parts;
  if (west >= east || south >= north) return undefined;
  if (west < -180 || east > 180 || south < -90 || north > 90) return undefined;
  return { west, south, east, north };
}

/** A range with either end open. Compared as numeric, so that "2.5 bedrooms" is a question with an answer and not an error. */
const within = (value: SQL, min?: number, max?: number): SQL[] => [
  ...(min != null ? [sql`${value} >= ${min}::numeric`] : []),
  ...(max != null ? [sql`${value} <= ${max}::numeric`] : []),
];

/** A question a listing may have left blank: what satisfies it, and what its value is, null where it was not answered. */
type Question = { name: string; matches: SQL; value: SQL };

/**
 * The questions a search asks that a listing can leave blank. Everything else it
 * asks, every listing answers. Which described fields exist is not known here.
 */
function questions(f: SearchFilters): Question[] {
  const range = (name: string, value: SQL, min?: number, max?: number): Question[] =>
    min == null && max == null ? [] : [{ name, value, matches: and(...within(value, min, max))! }];
  return [
    ...range("LivingArea", sql`${property.LivingArea}`, f.minLivingArea, f.maxLivingArea),
    ...range("LotSizeAcres", sql`${property.LotSizeAcres}`, f.minLotSizeAcres, f.maxLotSizeAcres),
    ...range("YearBuilt", sql`${property.YearBuilt}`, f.minYearBuilt, f.maxYearBuilt),
    ...range(MONTHLY_DUES, monthlyDuesSql(), f.minMonthlyDues, f.maxMonthlyDues),
    ...Object.entries(f.fields ?? {}).map(([name, c]): Question => {
      const value = sql`(${property.OsmlsLocalFields} ->> ${name}::text)`;
      return {
        name,
        value,
        matches: and(
          ...within(sql`${value}::numeric`, c.min, c.max),
          c.is !== undefined ? sql`${property.OsmlsLocalFields} @> ${JSON.stringify({ [name]: c.is })}::jsonb` : undefined,
        )!,
      };
    }),
  ];
}

/** Not a field of its own, so it is named here: the fees reported, by the month. */
const MONTHLY_DUES = "MonthlyDues";
const BUILT_IN_QUESTIONS: Readonly<Record<string, { label: string; propertyTypes: readonly string[] }>> = {
  LotSizeAcres: { label: "Lot size", propertyTypes: PROPERTY_TYPES },
  // Land has no building to ask about, though the form lets these be filled in.
  LivingArea: { label: "Living area", propertyTypes: PROPERTY_TYPES.filter(hasRooms) },
  YearBuilt: { label: "Year built", propertyTypes: PROPERTY_TYPES.filter(hasRooms) },
};

/** What a question is called and which property types it is asked of. A field no longer in use is asked of none. */
function askedOf(name: string, definitions: readonly FieldDefinition[]): { label: string; propertyTypes: readonly string[] } {
  if (isOwnKey(BUILT_IN_QUESTIONS, name)) return BUILT_IN_QUESTIONS[name];
  const d = definitions.find((x) => x.name === (name === MONTHLY_DUES ? "AssociationFee" : name));
  return { label: name === MONTHLY_DUES ? "Association dues" : (d?.label ?? name), propertyTypes: d && !d.retired ? d.propertyTypes : [] };
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/** The words of a search box, without the punctuation around them. */
export const searchWords = (text: string): string[] =>
  text
    .split(/[\s,#]+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);

/**
 * One box for an address, city, ZIP code or listing number. Every word must
 * begin a word of the address, so "12 oak port" finds 12 Oak St, Port Alder and
 * not 312 Oakley. A listing number can be typed whole or from its beginning,
 * and without its letters.
 */
const textConditions = (text: string | undefined): SQL[] =>
  searchWords(text ?? "").map((word) => {
    const literal = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return sql`(${property.UnparsedAddress} ~* ${`\\m${literal}`} or ${property.ListingId} ilike ${`${escapeLike(word)}%`}${
      /^\d+$/.test(word) ? sql` or ${property.ListingId} ~* ${`^[a-z]+${word}$`}` : sql``
    })`;
  });

/** Today where the MLS is, read by the database. For work that has no settings in hand. */
export const MLS_TODAY = sql`(now() at time zone (select ${marketTimeSettings.TimeZone} from ${marketTimeSettings} order by ${marketTimeSettings.Version} desc limit 1))::date`;

/**
 * The search's conditions on a listing, apart from the map area. Status and list
 * price can be given as expressions, so the same conditions can be asked of what
 * a listing's status and price used to be (see src/lib/activity.ts).
 *
 * `today` is not optional: a search for the last 90 days means nothing without it.
 */
export function fieldConditions(f: SearchFilters, today: SQL, as: { status?: SQL; listPrice?: SQL } = {}): SQL | undefined {
  return and(...certainConditions(f, today, as), ...questions(f).map((q) => q.matches));
}

/** The part of a search that every listing answers. */
function certainConditions(f: SearchFilters, today: SQL, as: { status?: SQL; listPrice?: SQL } = {}): (SQL | undefined)[] {
  const status = as.status ?? sql`${property.StandardStatus}`;
  const listPrice = as.listPrice ?? sql`${property.ListPrice}`;
  return [
    seenBy(f.seenAs),
    ...textConditions(f.text),
    f.listingId ? ilike(property.ListingId, escapeLike(f.listingId.trim())) : undefined,
    f.address ? ilike(property.UnparsedAddress, `%${escapeLike(f.address.trim())}%`) : undefined,
    f.city ? ilike(property.City, escapeLike(f.city.trim())) : undefined,
    f.postalCode ? ilike(property.PostalCode, `${escapeLike(f.postalCode.trim())}%`) : undefined,
    f.minPrice != null ? sql`${listPrice} >= ${f.minPrice}` : undefined,
    f.maxPrice != null ? sql`${listPrice} <= ${f.maxPrice}` : undefined,
    // Blank only where they are not asked (land), so not questions a listing left unanswered.
    ...within(sql`${property.BedroomsTotal}`, f.minBeds, f.maxBeds),
    ...within(sql`${property.BathroomsTotalInteger}`, f.minBaths, f.maxBaths),
    f.statuses?.length ? inArray(status, f.statuses) : undefined,
    f.propertyTypes?.length ? inArray(property.PropertyType, f.propertyTypes) : undefined,
    f.listAgentKey ? eq(property.ListAgentKey, f.listAgentKey) : undefined,
    isIsoDate(f.closedFrom) ? gte(property.CloseDate, f.closedFrom) : undefined,
    isIsoDate(f.closedTo) ? lte(property.CloseDate, f.closedTo) : undefined,
    f.closedWithin
      ? // Today is one of the days, so the day the period is counted back to is not: 90 days are 90 dates.
        sql`(${property.CloseDate} > (${today} - ${CLOSED_WITHIN[f.closedWithin]}::interval)::date and ${property.CloseDate} <= ${today})`
      : undefined,
    ...within(sql`${property.ClosePrice}`, f.minClosePrice, f.maxClosePrice),
  ];
}

/**
 * Listings that fit everything asked except one question they left blank. Not
 * matches: they are counted and shown apart, for an agent to look into. One that
 * answered wrongly is never here, nor one with two blanks, nor one the question
 * is not asked of. `missing` is the name of the question, for each listing.
 */
function unansweredConditions(f: SearchFilters, today: SQL, definitions: readonly FieldDefinition[]) {
  const asked = questions(f).map((q) => {
    const { label, propertyTypes } = askedOf(q.name, definitions);
    const blank = propertyTypes.length ? sql`(${q.value} is null and ${inArray(property.PropertyType, propertyTypes as PropertyType[])})` : sql`false`;
    return { ...q, label, blank };
  });
  if (asked.length === 0) return null;
  return {
    where: and(
      ...certainConditions(f, today),
      ...asked.map((q) => sql`(${q.blank} or coalesce(${q.matches}, false))`),
      sql`(${sql.join(asked.map((q) => sql`(${q.blank})::int`), sql` + `)}) = 1`,
    ),
    missing: sql<string>`case ${sql.join(asked.map((q) => sql`when ${q.blank} then ${q.label}::text`), sql` `)} end`,
  };
}

/**
 * A listing with no pin cannot be shown to be inside the area, so an area search
 * leaves it out. BETWEEN is never true for a missing value.
 */
export function areaCondition(f: SearchFilters): SQL | undefined {
  return f.bounds
    ? and(
        between(property.Latitude, f.bounds.south, f.bounds.north),
        between(property.Longitude, f.bounds.west, f.bounds.east),
      )
    : undefined;
}

export type SearchOptions = {
  asOf?: Date;
  /**
   * Given the field descriptions, finds the listings that left exactly one
   * question blank instead of the ones that match.
   */
  unanswered?: readonly FieldDefinition[];
  /**
   * For a copy made for a client: listings their sellers have kept from the
   * public are not found at all. They take no place among those read, and are
   * in no total. A member's own search never sets this.
   */
  forClients?: true;
};

/** What a search looks for, with one moment and one set of settings behind it. */
async function searched(f: SearchFilters, options: SearchOptions) {
  const asOf = options.asOf ?? new Date();
  const settings = await currentSettings();
  const today = sql`${localDate(asOf, settings.timeZone)}::date`;
  const blank = options.unanswered ? unansweredConditions(f, today, options.unanswered) : null;
  const asked = options.unanswered ? (blank ? blank.where : sql`false`) : fieldConditions(f, today);
  const where = options.forClients ? and(asked, eq(property.OsmlsSeenBy, "Everyone")) : asked;
  return { asOf, settings, where, missing: blank?.missing ?? sql<string | null>`null::text` };
}

/** Whether this installation has a listing at all that this viewer may see, of any kind. */
export const hasListings = async (sight: Sight): Promise<boolean> => (await db.select({ key: property.ListingKey }).from(property).where(seenBy(sight)).limit(1)).length > 0;

/**
 * Reads up to MAX_SEARCH_RESULTS listings, or the stretch asked for. The total
 * is always of everything found. A stretch is read in the same order each time,
 * but a listing changed between two readings may move from one to another.
 */
export async function searchListings(filters: SearchFilters, options: SearchOptions & { limit?: number; offset?: number } = {}) {
  const f = filters;
  const limit = options.limit ?? MAX_SEARCH_RESULTS;
  const offset = options.offset ?? 0;
  // One moment for the whole search, so the order and the figures shown agree.
  const { asOf, settings, where: fieldFilters, missing } = await searched(f, options);
  const inArea = areaCondition(f);

  // How many there are in all, and how many match the other filters but have no pin.
  const [{ total, withoutLocation }] = await db
    .select({
      total: sql<number>`count(*) filter (where ${inArea ?? sql`true`})::int`,
      withoutLocation: sql<number>`count(*) filter (where ${property.Latitude} is null)::int`,
    })
    .from(property)
    .where(fieldFilters);

  // An own-key check: a plain "in" would accept "constructor" and find no order.
  const sort = isOwnKey(SEARCH_SORTS, f.sort) ? f.sort : "changed";
  // Days on market come from the same query that produces the figures shown. To put a search in their order they are
  // needed for every listing found, not only for the page read, so how they are worked out goes by how many that is.
  const byDays = sort === "dom_low" || sort === "dom_high";
  const figures = marketFactsJoin(sql`${property.ListingKey}`, asOf, settings, byDays && (await readsEachListing(total)));
  const dom = sql<number>`coalesce(mf.dom, 0)`;
  const tieBreak = [desc(property.ModificationTimestamp), asc(property.ListingId)];
  const order = {
    changed: tieBreak,
    price_high: [desc(property.ListPrice), ...tieBreak],
    price_low: [asc(property.ListPrice), ...tieBreak],
    closed_recent: [sql`${property.CloseDate} desc nulls last`, ...tieBreak],
    dom_low: [asc(dom), ...tieBreak],
    dom_high: [desc(dom), ...tieBreak],
  }[sort];

  const rows = await db
    .select({
      listing: property,
      agentName: member.MemberFullName,
      officeName: office.OfficeName,
      /** The one question this listing left blank, where that is what was looked for. */
      unanswered: missing,
      firstPhotoKey: sql<string | null>`(
        select m."MediaKey" from "Media" m
        where m."ResourceRecordKey" = "Property"."ListingKey" and m."MediaCategory" = 'Photo'
        order by m."Order" limit 1)`,
    })
    .from(property)
    .innerJoin(member, eq(member.MemberKey, property.ListAgentKey))
    .innerJoin(office, eq(office.OfficeKey, property.ListOfficeKey))
    .leftJoin(figures.from, figures.on)
    .where(and(fieldFilters, inArea))
    .orderBy(...order)
    .limit(limit)
    .offset(offset);

  const marketTime = await getMarketTime(
    rows.map((row) => row.listing.ListingKey),
    { asOf, settings },
  );
  const noMarketTime: MarketTime = {
    daysOnMarket: 0,
    cumulativeDaysOnMarket: 0,
    firstOnMarketDate: null,
    offMarketDate: null,
    continues: [],
  };

  return {
    // Search results never carry showing details, whoever is asking.
    rows: rows.map((row) => ({
      ...row,
      listing: withoutShowing(row.listing),
      marketTime: marketTime.get(row.listing.ListingKey) ?? noMarketTime,
    })),
    total,
    truncated: total > offset + rows.length,
    withoutLocation,
  };
}

export type Pin = { key: string; latitude: number; longitude: number; id: string; price: number };

/**
 * Where everything a search finds is on the map, however much of the list has
 * been read. Only what a pin needs: thousands may be sent at once.
 */
export async function searchPins(filters: SearchFilters, options: SearchOptions = {}): Promise<Pin[]> {
  const { where } = await searched(filters, options);
  const rows = await db
    .select({ key: property.ListingKey, latitude: property.Latitude, longitude: property.Longitude, id: property.ListingId, price: property.ListPrice })
    .from(property)
    .where(and(where, areaCondition(filters), isNotNull(property.Latitude)))
    .orderBy(asc(property.ListingId));
  return rows as Pin[];
}

/** How many listings left exactly one question blank, and which: the count for each question, most first. */
export async function countUnanswered(
  filters: SearchFilters,
  definitions: readonly FieldDefinition[],
  options: { asOf?: Date } = {},
): Promise<{ total: number; questions: { label: string; listings: number }[] }> {
  const { where, missing } = await searched(filters, { ...options, unanswered: definitions });
  const label = missing.as("label");
  const found = db.select({ label }).from(property).where(and(where, areaCondition(filters))).as("found");
  const rows = await db.select({ label: found.label, listings: count() }).from(found).groupBy(found.label).orderBy(desc(count()), asc(found.label));
  return { total: rows.reduce((n, r) => n + r.listings, 0), questions: rows.map((r) => ({ label: r.label!, listings: r.listings })) };
}

/**
 * A listing as one particular viewer may see it. Showing details and documents
 * the viewer is not allowed to see are left out here, so no screen can pass them
 * on by mistake.
 */
export async function getListing(listingKey: string, seenBy: Viewer) {
  if (!/^[0-9a-f-]{36}$/i.test(listingKey)) return null;
  const viewer = await withBrokerage(db, seenBy);
  const [row] = await db
    .select({ listing: property, agent: member, office })
    .from(property)
    .innerJoin(member, eq(member.MemberKey, property.ListAgentKey))
    .innerJoin(office, eq(office.OfficeKey, property.ListOfficeKey))
    .where(eq(property.ListingKey, listingKey));
  // One filed for its brokerage alone is, to anyone else, a listing that does not exist.
  if (!row || !seesListing(sightOf(viewer), row.listing)) return null;
  const allMedia = await db
    .select()
    .from(media)
    .where(eq(media.ResourceRecordKey, listingKey))
    .orderBy(asc(media.Order));
  const showingVisible = canViewShowing(viewer, row.listing);
  return {
    ...row,
    // Confidential. Null for everyone but the listing agent and MLS staff, and where none was recorded.
    expirationDate: canViewExpiration(viewer, row.listing) ? await expirationFor(db, listingKey) : null,
    listing: showingVisible ? row.listing : withoutShowing(row.listing),
    showingVisible,
    photos: allMedia.filter((m) => m.MediaCategory === "Photo"),
    documents: allMedia.filter(
      (m) => m.MediaCategory === "Document" && canViewDocument(viewer, row.listing, m.Permission),
    ),
  };
}

export async function getHistory(listingKey: string) {
  return db
    .select({ entry: historyTransactional, changedByName: member.MemberFullName, changedByRole: member.OsmlsRole })
    .from(historyTransactional)
    // A change OSMLS made by itself has no member: its row says so, and names the rule.
    .leftJoin(member, eq(member.MemberKey, historyTransactional.ChangedByMemberKey))
    .where(eq(historyTransactional.ResourceRecordKey, listingKey))
    .orderBy(desc(historyTransactional.ModificationTimestamp), desc(historyTransactional.OsmlsSequence));
}

/** A photo, for a member who may see the listing it is of. Null otherwise, and for anything that is not a photo. */
export async function getPhotoFor(seenAs: Sight, mediaKey: string) {
  if (!/^[0-9a-f-]{36}$/i.test(mediaKey)) return null;
  const [row] = await db
    .select({ photo: media })
    .from(media)
    .innerJoin(property, eq(property.ListingKey, media.ResourceRecordKey))
    .where(and(eq(media.MediaKey, mediaKey), eq(media.MediaCategory, "Photo"), seenBy(seenAs)));
  return row?.photo ?? null;
}

/**
 * A photo by its key alone, for a caller that has already settled whose it is
 * to see: a client link asks its own page first (shares.ts). Photos only. A
 * document's key is never served by the photo route.
 */
export async function getPhoto(mediaKey: string) {
  if (!/^[0-9a-f-]{36}$/i.test(mediaKey)) return null;
  const [row] = await db
    .select()
    .from(media)
    .where(and(eq(media.MediaKey, mediaKey), eq(media.MediaCategory, "Photo")));
  return row ?? null;
}
