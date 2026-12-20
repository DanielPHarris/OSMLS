import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { dataConsumer, dataRequest, media, member, type DataConsumer, type Member } from "../db/schema";
import { can } from "./access";
import { numberEvents } from "./entity-events";
import { ListingError } from "./listings";
import { appUrl } from "./mail";
import { getMarketTime, withOneSettingsVersion } from "./market-time";
import { actingStaff, takeAuthorityTurn } from "./members";
import { ODataError, isPlainText, isStorableText, parseCount, parseExpand, parseFilter, parseOrderBy, parseSelect, type Filter, type Literal, type Order } from "./odata";
import { isCalendarDate } from "./validation";
import {
  DEFAULT_PAGE_SIZE,
  DESCRIPTION_CHANGED,
  FIXED_LOOKUPS,
  FOUND_LOOKUPS,
  MAX_PAGE_SIZE,
  MAX_REQUESTS_PER_MINUTE,
  feedView,
  isFeedName,
  type EdmType,
  type FeedView,
  type ServedField,
  type ServedResource,
} from "./rules/data-exchange";

/*
 * The data exchange feed: a read-only RESO Web API (OData) endpoint for outside
 * systems. What it may carry is the export allowlist in
 * src/lib/rules/data-exchange.ts, and nothing else: every query here is built
 * from that list, column by column, so a field that is not on it cannot be
 * selected, filtered on, sorted by, or returned.
 *
 * A reader is a data consumer: a named record staff make, holding a bearer
 * token. Only a hash of the token is kept, so it can be shown once and never
 * read back.
 */

const notFound = () => new ListingError("Not found.");
const isKey = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Where the feed lives. The metadata document and every link in a response are under it. */
export const serviceRoot = () => `${appUrl()}/api/reso`;
export const photoUrl = (mediaKey: string) => `${appUrl()}/api/reso-photo/${mediaKey}`;

// ---- Data consumers ----

/**
 * Makes a data consumer and its bearer token. The token is returned here once
 * and cannot be read again: only its hash is stored.
 */
export async function createDataConsumer(actor: Member | null, input: { name?: unknown; feed?: unknown; expiresInDays?: unknown }): Promise<{ consumer: DataConsumer; token: string }> {
  if (!can(actor, "data")) throw notFound();
  // The feed is chosen, never assumed: there is no feed a consumer gets by default.
  const feed = input.feed;
  if (!isFeedName(feed)) throw new ListingError("Choose which feed this data consumer reads.", { feed: "Choose a feed." });
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) throw new ListingError("Give the data consumer a name.", { name: "A name is required." });
  if (name.length > 120) throw new ListingError("Keep the name to 120 characters.", { name: "Use 120 characters or fewer." });
  const days = input.expiresInDays == null || input.expiresInDays === "" ? null : Number(input.expiresInDays);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) {
    throw new ListingError("Give the expiry as a whole number of days, or leave it blank.", { expiresInDays: "Enter 1 to 3650 days, or nothing." });
  }
  const token = randomBytes(32).toString("base64url");
  const consumer = await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "data");
    const [row] = await tx
      .insert(dataConsumer)
      .values({
        ConsumerName: name,
        Feed: feed,
        OsmlsTokenHash: hashToken(token),
        CreatedByMemberKey: by.MemberKey,
        ExpirationTimestamp: days === null ? null : new Date(Date.now() + days * 24 * 60 * 60 * 1000),
      })
      .returning();
    return row;
  });
  return { consumer, token };
}

/** Ends a data consumer's access. Its token is refused from the next request. Revoking twice changes nothing. */
export async function revokeDataConsumer(actor: Member | null, consumerKey: unknown): Promise<void> {
  if (!can(actor, "data") || !isKey(consumerKey)) throw notFound();
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "data");
    const [found] = await tx.select().from(dataConsumer).where(eq(dataConsumer.ConsumerKey, consumerKey)).for("update");
    if (!found) throw notFound();
    if (found.RevokedTimestamp) return;
    await tx.update(dataConsumer).set({ RevokedTimestamp: new Date(), RevokedByMemberKey: by.MemberKey }).where(eq(dataConsumer.ConsumerKey, consumerKey));
  });
}

/** Every data consumer, newest first, without its token hash. Null for anyone who does not manage data access. */
export async function listDataConsumers(actor: Member | null) {
  if (!can(actor, "data")) return null;
  return db
    .select({
      consumerKey: dataConsumer.ConsumerKey,
      name: dataConsumer.ConsumerName,
      feed: dataConsumer.Feed,
      createdAt: dataConsumer.OriginalEntryTimestamp,
      createdBy: member.MemberFullName,
      expiresAt: dataConsumer.ExpirationTimestamp,
      revokedAt: dataConsumer.RevokedTimestamp,
      // Decided by the database's clock, the same one a request's token is checked against.
      state: sql<"Active" | "Expired" | "Revoked">`case when ${dataConsumer.RevokedTimestamp} is not null then 'Revoked' when ${dataConsumer.ExpirationTimestamp} <= now() then 'Expired' else 'Active' end`,
      requests: sql<number>`(select count(*)::int from "OsmlsDataRequest" r where r."ConsumerKey" = "OsmlsDataConsumer"."ConsumerKey")`,
      lastRequestAt: sql<Date | null>`(select max(r."RequestTimestamp") from "OsmlsDataRequest" r where r."ConsumerKey" = "OsmlsDataConsumer"."ConsumerKey")`,
    })
    .from(dataConsumer)
    .innerJoin(member, eq(member.MemberKey, dataConsumer.CreatedByMemberKey))
    .orderBy(desc(dataConsumer.OriginalEntryTimestamp));
}

/**
 * The data consumer a request's Authorization header belongs to, or null. A
 * token that is unknown, revoked, or past its expiry is no token: the caller
 * answers all three alike.
 */
export async function consumerFor(authorization: string | null): Promise<DataConsumer | null> {
  const match = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(authorization ?? "");
  if (!match) return null;
  const [found] = await db
    .select()
    .from(dataConsumer)
    .where(
      and(
        eq(dataConsumer.OsmlsTokenHash, hashToken(match[1])),
        isNull(dataConsumer.RevokedTimestamp),
        sql`(${dataConsumer.ExpirationTimestamp} is null or ${dataConsumer.ExpirationTimestamp} > now())`,
      ),
    );
  return found ?? null;
}

/**
 * Takes one of a data consumer's requests for this minute, or finds there are
 * none left. Counting and taking are one step per consumer: its row is locked,
 * the last minute's requests are counted, and the new one is written to the
 * request log before the lock is let go. So requests arriving at the same
 * moment are counted in turn, and the log entry is itself the place taken.
 *
 * The consumer is read again from that locked row. A request that found its
 * token good and then waited here while the consumer was being revoked is
 * refused: it is answered as the token is once the wait is over.
 *
 * Returns the key of the log entry, to be finished with `finishRequest` once
 * the answer is known; "limit" when the consumer has none left this minute
 * (logged, and not counted against the limit); or "refused" when the token is
 * no longer good.
 */
export async function admitRequest(consumer: DataConsumer, resource: string, query: string): Promise<number | "limit" | "refused"> {
  return db.transaction(async (tx) => {
    const [stillGood] = await tx
      .select({ key: dataConsumer.ConsumerKey })
      .from(dataConsumer)
      .where(
        and(
          eq(dataConsumer.ConsumerKey, consumer.ConsumerKey),
          isNull(dataConsumer.RevokedTimestamp),
          sql`(${dataConsumer.ExpirationTimestamp} is null or ${dataConsumer.ExpirationTimestamp} > now())`,
        ),
      )
      .for("update");
    if (!stillGood) return "refused";
    const [{ recent }] = await tx
      .select({ recent: sql<number>`count(*)::int` })
      .from(dataRequest)
      .where(and(eq(dataRequest.ConsumerKey, consumer.ConsumerKey), sql`${dataRequest.Status} <> 429`, sql`${dataRequest.RequestTimestamp} > now() - interval '1 minute'`));
    const admitted = recent < MAX_REQUESTS_PER_MINUTE;
    const [row] = await tx
      .insert(dataRequest)
      // Status 0 until the answer is known.
      .values({ ConsumerKey: consumer.ConsumerKey, Feed: consumer.Feed, ResourceName: resource.slice(0, 200), Query: query.slice(0, 2000), Status: admitted ? 0 : 429, RecordCount: 0 })
      .returning({ key: dataRequest.RequestKey });
    return admitted ? row.key : "limit";
  });
}

/** Completes a request's log entry with how it was answered and how many records it was given. */
export const finishRequest = (requestKey: number, status: number, records: number) =>
  db.update(dataRequest).set({ Status: status, RecordCount: records }).where(eq(dataRequest.RequestKey, requestKey));

// ---- Reading records ----

/*
 * Every read is one SQL query over one relation, built from the allowlist:
 *
 * - a table, for records OSMLS stores;
 * - a table joined to the days-on-market figures, when a query filters or
 *   sorts on them (they are not stored, so they are worked out for every
 *   listing first, by the one calculation the screens use);
 * - a relation made from the allowlist itself, for Field and Lookup.
 *
 * Filtering, ordering, counting and paging are then the same for all three.
 */

const PG_TYPE: Record<EdmType, string> = { "Edm.String": "text", "Edm.Int32": "integer", "Edm.Decimal": "numeric", "Edm.Date": "date", "Edm.DateTimeOffset": "timestamptz", "Edm.Boolean": "boolean", "Edm.Int64": "bigint" };

/** A relation given to the database as one JSON value, with the columns named and typed from the allowlist. */
const relationOf = (alias: string, columns: readonly { name: string; type: EdmType }[], rows: unknown[]): SQL =>
  sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as ${sql.identifier(alias)}(${sql.join(
    columns.map((c) => sql`${sql.identifier(c.name)} ${sql.raw(PG_TYPE[c.type])}`),
    sql`, `,
  )})`;

/** A field in a query: its column, or what the consumer's feed gives in its place. */
const column = (f: ServedField): SQL => (f.given ? sql.raw(f.given) : sql`${sql.identifier(f.name)}`);

/** The feed a data consumer reads. Its record says which; anything else is no feed at all. */
export function feedOf(consumer: Pick<DataConsumer, "Feed">): FeedView {
  if (!isFeedName(consumer.Feed)) throw new Error(`Data consumer has an unknown feed "${consumer.Feed}".`);
  return feedView(consumer.Feed);
}

/**
 * A field as it is compared, sorted, and paged by. A time is taken to the
 * millisecond, which is how it is served, so that a filter on a served value
 * finds the record it came from; what is stored keeps its full precision.
 * Text includes keys, so one expression serves every use.
 */
function comparableColumn(f: ServedField): SQL {
  if (f.type === "Edm.DateTimeOffset") return sql`date_trunc('milliseconds', ${column(f)})`;
  if (f.type === "Edm.String") return sql`${column(f)}::text`;
  return sql`${column(f)}`;
}

/** A field as the feed gives it: numbers as numbers, dates and times in ISO form, read in SQL so nothing depends on the driver. */
function output(f: ServedField): SQL {
  switch (f.type) {
    case "Edm.Decimal":
    // A whole number far below where a float stops being exact, given as a number and not as text.
    case "Edm.Int64":
      return sql`${column(f)}::float8`;
    case "Edm.Date":
      return sql`${column(f)}::text`;
    case "Edm.DateTimeOffset":
      return sql`to_char(${comparableColumn(f)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
    case "Edm.Int32":
    case "Edm.Boolean":
      return sql`${column(f)}`;
    default:
      return sql`${column(f)}::text`;
  }
}

function comparableValue(f: ServedField, v: string | number | boolean): SQL {
  if (f.type === "Edm.Boolean") return sql`${String(v)}::boolean`;
  if (f.type === "Edm.Date") return sql`${v}::date`;
  if (f.type === "Edm.DateTimeOffset") return sql`date_trunc('milliseconds', ${v}::timestamptz)`;
  if (f.type === "Edm.String") return sql`${v}::text`;
  return sql`${v}::numeric`;
}

function condition(filter: Filter): SQL {
  if ("left" in filter) {
    return filter.op === "and" ? sql`(${condition(filter.left)} and ${condition(filter.right)})` : sql`(${condition(filter.left)} or ${condition(filter.right)})`;
  }
  if ("operand" in filter) return sql`(not coalesce(${condition(filter.operand)}, false))`;
  const { field, value: v } = filter;
  const left = comparableColumn(field);
  if (v.kind === "null") return filter.op === "eq" ? sql`${left} is null` : sql`${left} is not null`;
  const operator = { eq: sql`=`, ne: sql`<>`, gt: sql`>`, ge: sql`>=`, lt: sql`<`, le: sql`<=` }[filter.op];
  return sql`${left} ${operator} ${comparableValue(field, (v as Exclude<Literal, { kind: "null" }>).value)}`;
}

/** A key that is a number is ordered as one: the log of changes is read in the order of its numbers. */
const isNumberKey = (keyField: ServedField) => keyField.type === "Edm.Int64" || keyField.type === "Edm.Int32";
const keyOrder = (keyField: ServedField) => (isNumberKey(keyField) ? sql`${column(keyField)}` : sql`${column(keyField)}::text collate "C"`);

/**
 * Where the next page starts: after the last record of the page before, in the
 * order asked for. A page link carries that record's place (its values of the
 * order fields, and its key) and not a count of records to skip, so a record
 * added or moved while a consumer is reading cannot make it repeat or miss one.
 */
function after(order: readonly Order[], keyField: ServedField, place: (string | null)[]): SQL {
  const same = (i: number) =>
    place[i] === null ? sql`${comparableColumn(order[i].field)} is null` : sql`${comparableColumn(order[i].field)} = ${comparableValue(order[i].field, place[i]!)}`;
  const beyond = (i: number): SQL => {
    const { field, descending } = order[i];
    const v = place[i];
    // Ascending puts empty values first; descending puts them last.
    if (!descending) return v === null ? sql`${comparableColumn(field)} is not null` : sql`${comparableColumn(field)} > ${comparableValue(field, v)}`;
    return v === null ? sql`false` : sql`(${comparableColumn(field)} < ${comparableValue(field, v)} or ${comparableColumn(field)} is null)`;
  };
  const alternatives: SQL[] = [];
  for (let i = 0; i <= order.length; i++) {
    const ties = Array.from({ length: i }, (_, j) => same(j));
    const then = i === order.length ? (isNumberKey(keyField) ? sql`${keyOrder(keyField)} > ${place[i]!}::bigint` : sql`${keyOrder(keyField)} > ${place[i]!}`) : beyond(i);
    alternatives.push(sql`(${sql.join([...ties, then], sql` and `)})`);
  }
  return sql`(${sql.join(alternatives, sql` or `)})`;
}

const encodePlace = (place: (string | null)[]) => Buffer.from(JSON.stringify(place)).toString("base64url");

/** Whether a value in a page link is one this service could have written for a field of that type. */
function isPlaceValue(type: EdmType, v: string): boolean {
  if (type === "Edm.Date") return isCalendarDate(v);
  // As the database writes a time: "2026-11-20 23:29:25.231+00".
  if (type === "Edm.DateTimeOffset") return /^\d{4}-\d{2}-\d{2} [0-2]\d:[0-5]\d:[0-5]\d(\.\d{1,6})?[+-]\d{2}(:\d{2}){0,2}$/.test(v) && isCalendarDate(v.slice(0, 10)) && Number(v.slice(11, 13)) < 24;
  // Any text a served field can hold, so that a link made from a record's own values is always accepted.
  if (type === "Edm.String") return isStorableText(v);
  if (type === "Edm.Boolean") return v === "true" || v === "false";
  return v.length <= 40 && /^-?\d+(\.\d+)?$/.test(v);
}

/**
 * Reads the place a page link carries. A link is given back by a consumer, so
 * it is checked like anything else a request holds: its shape, and that every
 * value in it is one the database will accept for its field.
 */
function decodePlace(token: string, order: readonly Order[]): (string | null)[] {
  try {
    const place: unknown = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    if (
      Array.isArray(place) &&
      place.length === order.length + 1 &&
      order.every((o, i) => place[i] === null || (typeof place[i] === "string" && isPlaceValue(o.field.type, place[i]))) &&
      typeof place[order.length] === "string" &&
      isPlainText(place[order.length])
    ) {
      return place;
    }
  } catch {
    // Falls through to the refusal below.
  }
  throw new ODataError("$skiptoken is not one this service gave for this query.");
}

// ---- The two resources that describe the feed ----

const spaced = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2");

/** One record per field the feed serves, of the resources that carry data. */
const fieldRecords = (view: FeedView) =>
  view.resources.filter((r) => !r.described).flatMap((r) =>
    r.fields.map((f) => ({ FieldKey: `${r.name}.${f.name}`, ResourceName: r.name, FieldName: f.name, DisplayName: spaced(f.name), ModificationTimestamp: DESCRIPTION_CHANGED })),
  );

const lookupKey = (name: string, value: string) => createHash("sha256").update(`${name}\n${value}`).digest("hex").slice(0, 32);

/**
 * One record per value of each lookup a served field holds. A fixed list is
 * given whole, each value marked as the standard value it is. A lookup OSMLS
 * does not fix is given as the values found in served records, and only
 * those; such a value is called standard only where the allowlist gives a
 * list to check it against, and it is on that list.
 */
async function lookupRecords(view: FeedView) {
  // Only lookups a field of this feed holds, and for each, only what this feed can hold.
  const fieldsOf = (lookup: string) => view.resources.flatMap((r) => r.fields.filter((f) => f.lookup === lookup).map((f) => ({ resource: r, field: f })));
  const fixed = Object.keys(FIXED_LOOKUPS).filter((name) => fieldsOf(name).length > 0).flatMap((name) =>
    view.fixedLookup(name)!.map((value) => ({ LookupKey: lookupKey(name, value), LookupName: name, LookupValue: value, StandardLookupValue: value, LegacyODataValue: null, ModificationTimestamp: DESCRIPTION_CHANGED })),
  );
  const found: typeof fixed = [];
  for (const [name, { sources, standard }] of Object.entries(FOUND_LOOKUPS)) {
    const values = new Map<string, string>();
    for (const source of sources) {
      // Looked for only where this feed serves the field, and only among the records this feed serves.
      const resource = view.resource(source.resource);
      if (!resource || !resource.fields.some((f) => f.name === source.field)) continue;
      // Only records the feed serves are looked at: the same fixed condition every read of the resource carries.
      const rows = (
        await db.execute(sql`
          select ${sql.identifier(source.field)}::text as value,
            to_char(max(date_trunc('milliseconds', "ModificationTimestamp")) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as changed
          from ${sql.identifier(resource.table)}
          where ${resource.only ? sql.raw(`(${resource.only})`) : sql`true`} and ${sql.identifier(source.field)} is not null
          group by 1`)
      ).rows as { value: string; changed: string }[];
      for (const row of rows) if (!values.has(row.value) || values.get(row.value)! < row.changed) values.set(row.value, row.changed);
    }
    for (const [value, changed] of values) {
      // Standard only if it is on the list given for this lookup; otherwise a local value, with no standard value claimed.
      const standardValue = standard?.includes(value) ? value : null;
      found.push({ LookupKey: lookupKey(name, value), LookupName: name, LookupValue: value, StandardLookupValue: standardValue as string, LegacyODataValue: null, ModificationTimestamp: changed });
    }
  }
  return [...fixed, ...found];
}

// ---- Answering a read ----

export type Page = {
  context: string;
  count?: number;
  value: Record<string, unknown>[];
  nextLink?: string;
};

const contextFor = (resource: ServedResource, selected: readonly ServedField[], all: boolean, one = false) =>
  `${serviceRoot()}/$metadata#${resource.name}${all ? "" : `(${selected.map((f) => f.name).join(",")})`}${one ? "/$entity" : ""}`;

const mentions = (filter: Filter | null, test: (f: ServedField) => boolean): boolean =>
  filter === null ? false : "left" in filter ? mentions(filter.left, test) || mentions(filter.right, test) : "operand" in filter ? mentions(filter.operand, test) : test(filter.field);

/** The relation a read is made over, and which of its derived fields that relation already holds. */
async function relationFor(view: FeedView, resource: ServedResource, needsFigures: boolean, asOf: Date): Promise<{ from: SQL; holds: (f: ServedField) => boolean }> {
  if (resource.described === "fields") return { from: relationOf(resource.table, resource.fields, fieldRecords(view)), holds: () => true };
  if (resource.described === "lookups") return { from: relationOf(resource.table, resource.fields, await lookupRecords(view)), holds: () => true };
  const table = sql.identifier(resource.table);
  if (!needsFigures) return { from: sql`${table}`, holds: (f) => !f.derived };
  // Filtering or sorting on the figures needs them for every served listing, not only for one page.
  const keyField = resource.fields.find((f) => f.name === resource.key)!;
  const keys = (
    await db.execute(sql`select ${column(keyField)}::text as key from ${table} where ${resource.only ? sql.raw(`(${resource.only})`) : sql`true`}`)
  ).rows.map((r) => String(r.key));
  const marketTime = await getMarketTime(keys, { asOf });
  const figures = keys.map((key) => ({ __listing: key, DaysOnMarket: marketTime.get(key)?.daysOnMarket ?? 0, CumulativeDaysOnMarket: marketTime.get(key)?.cumulativeDaysOnMarket ?? 0 }));
  const columns = [{ name: "__listing", type: "Edm.String" as const }, ...resource.fields.filter((f) => f.derived && f.queryable)];
  return {
    from: sql`${table} join ${relationOf("__figures", columns, figures)} on "__figures"."__listing" = ${column(keyField)}::text`,
    holds: (f) => !f.derived || !!f.queryable,
  };
}

/** Fills in, for the records on one page, the derived fields the relation did not hold. */
async function derive(resource: ServedResource, missing: readonly ServedField[], rows: Record<string, unknown>[], asOf: Date) {
  const names = new Set(missing.map((f) => f.name));
  if (names.size === 0 || rows.length === 0) return;
  if (resource.name === "Property") {
    const marketTime = await getMarketTime(rows.map((r) => String(r.__key)), { asOf });
    for (const row of rows) {
      const found = marketTime.get(String(row.__key));
      if (names.has("DaysOnMarket")) row.DaysOnMarket = found?.daysOnMarket ?? 0;
      if (names.has("CumulativeDaysOnMarket")) row.CumulativeDaysOnMarket = found?.cumulativeDaysOnMarket ?? 0;
    }
  }
  if (resource.name === "Media" && names.has("MediaURL")) for (const row of rows) row.MediaURL = photoUrl(String(row.__key));
}

/** The records of another served resource that belong to the records on a page, held to that resource's own allowlist and condition. */
async function expanded(view: FeedView, expand: NonNullable<ServedResource["expand"]>, parentKeys: string[], asOf: Date): Promise<Map<string, Record<string, unknown>[]>> {
  const resource = view.resource(expand.resource)!;
  const out = new Map<string, Record<string, unknown>[]>();
  if (parentKeys.length === 0) return out;
  const keyField = resource.fields.find((f) => f.name === resource.key)!;
  const on = resource.fields.find((f) => f.name === expand.on)!;
  const by = resource.fields.find((f) => f.name === expand.orderBy)!;
  const stored = resource.fields.filter((f) => !f.derived);
  const rows = (
    await db.execute(sql`
      select ${column(keyField)}::text as "__key", ${column(on)}::text as "__parent", ${sql.join(stored.map((f) => sql`${output(f)} as ${sql.identifier(f.name)}`), sql`, `)}
      from ${sql.identifier(resource.table)}
      where ${resource.only ? sql.raw(`(${resource.only})`) : sql`true`} and ${column(on)}::text in (${sql.join(parentKeys.map((k) => sql`${k}`), sql`, `)})
      order by ${column(by)}, ${keyOrder(keyField)}`)
  ).rows as Record<string, unknown>[];
  await derive(resource, resource.fields.filter((f) => f.derived), rows, asOf);
  for (const row of rows) {
    const shaped = Object.fromEntries(resource.fields.map((f) => [f.name, row[f.name] ?? null]));
    out.set(String(row.__parent), [...(out.get(String(row.__parent)) ?? []), shaped]);
  }
  return out;
}

const OPTIONS = ["$select", "$filter", "$orderby", "$top", "$skip", "$skiptoken", "$count", "$expand", "$format"];

/**
 * Answers one read of a served resource: a page of records, or one record when
 * `key` is given. Everything the request names is checked against the
 * allowlist first; an unknown resource, field or option is refused.
 *
 * $top is the most records the consumer wants. A page holds that many, or the
 * server's own limit if that is fewer (the consumer may ask for a lower limit
 * with `maxPageSize`), and only a page the server cut short carries a link to
 * the next.
 */
export async function readResource(
  view: FeedView,
  resourceName: string,
  params: URLSearchParams,
  key?: string,
  options: { maxPageSize?: number | null } = {},
): Promise<Page | Record<string, unknown>> {
  const resource = view.resource(resourceName);
  if (!resource) throw new ODataError(`There is no resource "${resourceName}".`, 404, "NotFound");
  for (const name of params.keys()) if (!OPTIONS.includes(name)) throw new ODataError(`The query option "${name}" is not supported.`);
  const selected = parseSelect(resource, params.get("$select"));
  const all = !params.get("$select") || params.get("$select")!.trim() === "*";
  const expands = parseExpand(resource, params.get("$expand"));
  const filter = key === undefined ? parseFilter(resource, params.get("$filter")) : null;
  const order = key === undefined ? parseOrderBy(resource, params.get("$orderby")) : [];
  const wanted = params.get("$top") === null ? null : parseCount("$top", params.get("$top"), 0);
  const skip = parseCount("$skip", params.get("$skip"), 0);
  // A key the database could not even compare with is a key nothing has.
  if (key !== undefined && !isPlainText(key)) throw new ODataError(`There is no ${resource.name} with that key.`, 404, "NotFound");
  const token = key === undefined ? params.get("$skiptoken") : null;
  if (token !== null && params.get("$skip") !== null) throw new ODataError("Use $skip or $skiptoken, not both.");
  if (params.get("$count") && !["true", "false"].includes(params.get("$count")!)) throw new ODataError("$count must be true or false.");
  const wantsCount = params.get("$count") === "true";
  const limit = Math.min(options.maxPageSize ?? (wanted === null ? DEFAULT_PAGE_SIZE : MAX_PAGE_SIZE), MAX_PAGE_SIZE);
  const pageSize = wanted === null ? limit : Math.min(wanted, limit);

  const keyField = resource.fields.find((f) => f.name === resource.key)!;
  const isFigure = (f: ServedField) => !!f.derived && !!f.queryable;
  const needsFigures = mentions(filter, isFigure) || order.some((o) => isFigure(o.field));

  // A page link's key for a resource whose key is a number is a number, or the link is not one of ours.
  if (token !== null && isNumberKey(keyField) && !/^\d{1,18}$/.test(String(decodePlace(token, order).at(-1)))) throw new ODataError("$skiptoken is not one this service gave for this query.");
  // Changes made since the log was last read are given their numbers before it is read again.
  if (resource.name === "EntityEvent") await numberEvents();

  return withOneSettingsVersion(async () => {
    // One moment for the whole answer, so every figure in it is as of the same time.
    const asOf = new Date();
    const { from, holds } = await relationFor(view, resource, needsFigures, asOf);
    // What the result is, without regard to which page of it is wanted.
    const matching = sql.join(
      [
        resource.only && !resource.described ? sql.raw(`(${resource.only})`) : sql`true`,
        filter ? condition(filter) : sql`true`,
        key === undefined ? sql`true` : sql`${column(keyField)}::text = ${key}`,
      ],
      sql` and `,
    );
    const where = token === null ? matching : sql`${matching} and ${after(order, keyField, decodePlace(token, order))}`;
    const columns = sql.join(
      [
        sql`${column(keyField)}::text as "__key"`,
        // Each record's place in the order, for the link to the page after it.
        ...order.map((o, i) => sql`${comparableColumn(o.field)}::text as ${sql.identifier(`__place${i}`)}`),
        ...selected.filter(holds).map((f) => sql`${output(f)} as ${sql.identifier(f.name)}`),
      ],
      sql`, `,
    );
    // Always ending in the key, so no two records share a place and the order never varies.
    const ordering = sql.join(
      [...order.map((o) => (o.descending ? sql`${comparableColumn(o.field)} desc nulls last` : sql`${comparableColumn(o.field)} asc nulls first`)), sql`${keyOrder(keyField)} asc`],
      sql`, `,
    );
    // One more than the page, to know whether there is another.
    const found = (await db.execute(sql`select ${columns} from ${from} where ${where} order by ${ordering} limit ${pageSize + 1} offset ${skip}`)).rows as Record<string, unknown>[];
    const rows = found.slice(0, pageSize);
    await derive(resource, selected.filter((f) => !holds(f)), rows, asOf);
    const shaped = rows.map((row) => Object.fromEntries(selected.map((f) => [f.name, row[f.name] ?? null])) as Record<string, unknown>);
    for (const expand of expands) {
      const children = await expanded(view, expand, rows.map((r) => String(r.__key)), asOf);
      rows.forEach((row, i) => (shaped[i][expand.name] = children.get(String(row.__key)) ?? []));
    }
    if (key !== undefined) {
      if (shaped.length === 0) throw new ODataError(`There is no ${resource.name} with that key.`, 404, "NotFound");
      return { "@odata.context": contextFor(resource, selected, all, true), ...shaped[0] };
    }
    const page: Page = { context: contextFor(resource, selected, all), value: shaped };
    // The count is of the whole result, whichever page this is.
    if (wantsCount) page.count = Number((await db.execute(sql`select count(*)::int as n from ${from} where ${matching}`)).rows[0].n);
    const stillWanted = wanted === null ? null : wanted - rows.length;
    if (found.length > pageSize && rows.length > 0 && (stillWanted === null || stillWanted > 0)) {
      const last = rows[rows.length - 1];
      const next = new URLSearchParams(params);
      next.delete("$skip");
      next.delete("$top");
      if (stillWanted !== null) next.set("$top", String(stillWanted));
      next.set("$skiptoken", encodePlace([...order.map((_, i) => (last[`__place${i}`] as string | null) ?? null), String(last.__key)]));
      page.nextLink = `${serviceRoot()}/${resource.name}?${next.toString().replace(/%24/g, "$")}`;
    }
    return page;
  });
}

/**
 * A photo's record, for the photo route, if the consumer's feed carries it.
 * Null for a document, a photo of a listing the feed does not carry, another
 * kind of record, or no record: all alike. The feed's own condition on Media
 * decides, the same one every read of Media carries.
 */
export async function servedPhoto(view: FeedView, mediaKey: string) {
  const resource = view.resource("Media");
  if (!isKey(mediaKey) || !resource) return null;
  const [row] = await db
    .select()
    .from(media)
    .where(and(eq(media.MediaKey, mediaKey), resource.only ? sql.raw(`(${resource.only})`) : sql`true`));
  return row ?? null;
}

// ---- Describing the feed ----

const xml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** The OData metadata document for a feed, written from that feed's part of the allowlist and from nothing else. */
export function metadataDocument(view: FeedView): string {
  const types = view.resources.map((r) => {
    const properties = r.fields
      .map((f) => {
        const facets = f.type === "Edm.DateTimeOffset" ? ` Precision="27"` : "";
        const open = `        <Property Name="${xml(f.name)}" Type="${f.type}"${f.name === r.key ? ` Nullable="false"` : ""}${facets}`;
        // A field that holds one of a list of values says which list, so its values can be read from the Lookup resource.
        return f.lookup ? `${open}>\n          <Annotation Term="RESO.OData.Metadata.LookupName" String="${xml(f.lookup)}"/>\n        </Property>` : `${open}/>`;
      })
      .join("\n");
    const navigation = r.expand ? `\n        <NavigationProperty Name="${xml(r.expand.name)}" Type="Collection(org.reso.metadata.${xml(r.expand.resource)})"/>` : "";
    return `      <EntityType Name="${xml(r.name)}">\n        <Key><PropertyRef Name="${xml(r.key)}"/></Key>\n${properties}${navigation}\n      </EntityType>`;
  }).join("\n");
  const sets = view.resources.map((r) => {
    const open = `        <EntitySet Name="${xml(r.name)}" EntityType="org.reso.metadata.${xml(r.name)}"`;
    return r.expand ? `${open}>\n          <NavigationPropertyBinding Path="${xml(r.expand.name)}" Target="${xml(r.expand.resource)}"/>\n        </EntitySet>` : `${open}/>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<edmx:Edmx xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx" Version="4.0">
  <edmx:DataServices>
    <Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="org.reso.metadata">
${types}
      <EntityContainer Name="Default">
${sets}
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>
`;
}

/** The service document: the resources the feed has. */
export const serviceDocument = (view: FeedView) => ({
  "@odata.context": `${serviceRoot()}/$metadata`,
  value: view.resources.map((r) => ({ name: r.name, kind: "EntitySet", url: r.name })),
});
