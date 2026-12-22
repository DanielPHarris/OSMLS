import { sql } from "drizzle-orm";
import { db } from "../db";
import { FEED_NAMES, PHOTO_OF_A_LISTING, feedView } from "./rules/data-exchange";

/*
 * The feed's log of changes (RESO's EntityEvent, RCP-27): how a reader that
 * keeps a copy learns that a record was made, changed, or is no longer its to
 * read. It follows the log in order and fetches each record named. One it can
 * no longer fetch has left its feed, and it removes its copy.
 *
 * A row is written by a database trigger, in the transaction that makes the
 * change, whenever a listing, a photo, an agent or an office is made, changed
 * or removed. So no way of changing a record, now or later, can forget to.
 *
 * Each row says which feeds it is for: those that carried the record before
 * the change, or carry it after. A reader is given only its own feed's rows.
 * So it is told when a record it could read is withdrawn, and is never told of
 * one that was never its to read.
 *
 * Which records a feed carries is written once, in the feeds themselves
 * (rules/data-exchange.ts). The triggers are made from those same conditions,
 * here, each time migrations are applied, so the two cannot come apart.
 */

/** The served tables a change to which is logged, with their keys. Offices and agents first: a listing names them. */
const LOGGED = [
  { resource: "Office", table: "Office", key: "OfficeKey" },
  { resource: "Member", table: "Member", key: "MemberKey" },
  { resource: "Property", table: "Property", key: "ListingKey" },
  { resource: "Media", table: "Media", key: "MediaKey" },
] as const;

const functionName = (table: string) => `osmls_feeds_of_${table.toLowerCase()}`;

/** For one row of a table: the feeds that carry it, by each feed's own condition. */
function feedsOf(table: string, resource: string): string {
  const cases = FEED_NAMES.map((feed) => {
    const served = feedView(feed).resource(resource);
    // A feed that does not have the resource carries none of its records.
    return `case when ${served ? `(${served.only ?? "true"})` : "false"} then '${feed}' end`;
  });
  return `create or replace function ${functionName(table)}(r "${table}") returns text[] language sql stable as $fn$
  select array_remove(array[${cases.join(", ")}], null)::text[] from (select (r).*) as "${table}"
$fn$`;
}

/** Everything that writes the log, as statements to run in order. Running them again changes nothing. */
export function eventTriggerStatements(): string[] {
  const note = `create or replace function osmls_note_event(text, text, text[]) returns void language sql as $fn$
  insert into "OsmlsEntityEvent" ("ResourceName", "ResourceRecordKey", "OsmlsFeeds") select $1, $2, $3 where cardinality($3) > 0
$fn$`;

  // An agent, an office or a photo: logged for the feeds that carried it before, or carry it after.
  const plain = ({ resource, table, key }: (typeof LOGGED)[number]) => `create or replace function osmls_log_${table.toLowerCase()}() returns trigger language plpgsql as $fn$
declare
  was text[] := '{}';
  now_ text[] := '{}';
begin
  if tg_op = 'UPDATE' and old is not distinct from new then return null; end if;
  if tg_op <> 'INSERT' then was := ${functionName(table)}(old); end if;
  if tg_op <> 'DELETE' then now_ := ${functionName(table)}(new); end if;
  perform osmls_note_event('${resource}', (case when tg_op = 'DELETE' then old."${key}" else new."${key}" end)::text, array(select distinct unnest(was || now_)));
  return null;
end
$fn$`;

  // A listing. When it enters or leaves a feed, or changes agent or office, those may enter or leave with it, and its
  // photos do. They are logged for the same feeds as the listing's own change: an agent, office or photo is never in a
  // feed its listing was not in. Its documents are not logged at all. Agent and office first, then the listing, then its photos, so a reader replaying the
  // log always has what a record refers to.
  const listing = `create or replace function osmls_log_property() returns trigger language plpgsql as $fn$
declare
  was text[] := '{}';
  now_ text[] := '{}';
  either text[];
  moved boolean;
begin
  if tg_op = 'UPDATE' and old is not distinct from new then return null; end if;
  if tg_op <> 'INSERT' then was := ${functionName("Property")}(old); end if;
  if tg_op <> 'DELETE' then now_ := ${functionName("Property")}(new); end if;
  either := array(select distinct unnest(was || now_));
  moved := tg_op <> 'UPDATE' or not (was @> now_ and now_ @> was);
  if moved or old."ListAgentKey" is distinct from new."ListAgentKey" or old."ListOfficeKey" is distinct from new."ListOfficeKey" then
    if tg_op <> 'INSERT' then
      perform osmls_note_event('Office', old."ListOfficeKey"::text, was);
      perform osmls_note_event('Member', old."ListAgentKey"::text, was);
    end if;
    if tg_op <> 'DELETE' then
      perform osmls_note_event('Office', new."ListOfficeKey"::text, now_);
      perform osmls_note_event('Member', new."ListAgentKey"::text, now_);
    end if;
  end if;
  perform osmls_note_event('Property', (case when tg_op = 'DELETE' then old."ListingKey" else new."ListingKey" end)::text, either);
  if moved and tg_op = 'UPDATE' then
    -- Its photos, and only its photos: a document is in the same table, and is never a feed's to know of.
    perform osmls_note_event('Media', "Media"."MediaKey"::text, either) from "Media" where "Media"."ResourceRecordKey" = new."ListingKey" and (${PHOTO_OF_A_LISTING}) order by "Media"."Order", "Media"."MediaKey";
  end if;
  return null;
end
$fn$`;

  const triggers = LOGGED.flatMap(({ table }) => [
    `drop trigger if exists osmls_log_changes on "${table}"`,
    `create trigger osmls_log_changes after insert or update or delete on "${table}" for each row execute function osmls_log_${table.toLowerCase()}()`,
  ]);
  return [...LOGGED.map((l) => feedsOf(l.table, l.resource)), note, ...LOGGED.filter((l) => l.table !== "Property").map(plain), listing, ...triggers];
}

/** One lock for everything that numbers or first fills the log. */
const LOG_TURN = sql`select pg_advisory_xact_lock(hashtext('osmls:entity-events'))`;

/**
 * Installs the triggers, and on an installation whose log is empty writes one
 * row for each record a feed carries now, so that a reader starting from the
 * beginning of the log comes to hold everything. Run after migrations.
 */
export async function installEventLog(): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(LOG_TURN);
    for (const statement of eventTriggerStatements()) await tx.execute(sql.raw(statement));
    const [{ n }] = (await tx.execute(sql`select count(*)::int as n from (select 1 from "OsmlsEntityEvent" limit 1) e`)).rows as { n: number }[];
    if (n > 0) return;
    for (const { resource, table, key } of LOGGED)
      await tx.execute(sql.raw(`select osmls_note_event('${resource}', t."${key}"::text, ${functionName(table)}(t)) from "${table}" t order by t."${key}"`));
  });
}

/**
 * Gives a number to each row that has none, in the order the rows were
 * written. Called before the log is read. Only rows whose transactions have
 * ended are seen here, and one reading at a time numbers them, so every number
 * given is above every number given before: a reader that has read up to a
 * number is never later passed by a lower one.
 */
export async function numberEvents(): Promise<void> {
  await db.transaction(async (tx) => {
    // Nothing to do, most times: answered without waiting for anyone.
    if ((await tx.execute(sql`select 1 from "OsmlsEntityEvent" where "EntityEventSequence" is null limit 1`)).rows.length === 0) return;
    await tx.execute(LOG_TURN);
    await tx.execute(sql`
      update "OsmlsEntityEvent" e set "EntityEventSequence" = n.number
      from (
        select "OsmlsEventKey", (select coalesce(max("EntityEventSequence"), 0) from "OsmlsEntityEvent") + row_number() over (order by "OsmlsEventKey") as number
        from "OsmlsEntityEvent" where "EntityEventSequence" is null
      ) n
      where e."OsmlsEventKey" = n."OsmlsEventKey"`);
  });
}
