# Data exchange

How listings leave and enter OSMLS: a read-only RESO Web API feed for outside systems, file export for members, importing new listings from a file, and a full export of everything for an MLS that is leaving.

[Back to the README](../README.md)

## Data exchange, a read-only RESO Web API feed

An outside system holding a bearer
token reads listings, agents, offices and photo records in the RESO Web API's
OData form, at `/api/reso`. A second, narrower feed, file export, and importing new listings are described after this.

**A distribution policy.** The feed is a new way for listing data to leave OSMLS.
It is wider than a client copy: it carries listings in every status, parcel and
coordinates, and agent and office records. It is narrower than what a member
sees: it never carries documents, showing instructions, or lock box details.
What it carries is for the MLS to decide; these are OSMLS's starting choices.

**The allowlist.** [src/lib/rules/data-exchange.ts](../src/lib/rules/data-exchange.ts)
lists every resource and field the feed may carry, by hand. It is the only source
for the feed's metadata, its Field and Lookup resources, its responses, and what
a query may name. A column added to the database is not served until it is added
there. **Administration**, then **Data access**, shows the list to staff.

| Resource | Carries |
| --- | --- |
| Property | Listings: identifiers, status, type, prices, dates, address, county, parcel, coordinates, rooms and size, public remarks, the seller's two instructions on public display, listing agent and office keys, timestamps, days on market and cumulative days on market |
| Member | Agents only: keys, member ID, name, status, office. No email or phone, and no MLS staff accounts |
| Office | Keys, office ID, name, main office, status, phone, city, state |
| Media | Photos of listings only: keys, order, description, type, and an address to fetch the photo from |
| EntityEvent | The log of changes, for a reader that keeps a copy: a number, the kind of record, and its key. See "Keeping a copy" below |
| Field, Lookup | The served fields, and the values of the fields that hold one of a list |

Never in the feed: showing instructions and contacts, lock box fields, documents
and their records, change history, flags, relisting links, saved work, shares,
members' email and phone, roles and capabilities, sign-in identities, and file
storage details. Naming something that is not served, in any query option or in
the address, is an error, never a silent omission.

**Reading it.**

- `$select`, `$filter` (comparisons joined by `and`, `or`, `not`), `$orderby`,
  `$top`, `$skip`, `$count`, one record by key, and `$expand=Media` on Property.
- `$top` is the most records wanted. A page holds at most 200; only a page the
  server cut short carries `@odata.nextLink`. `Prefer: odata.maxpagesize` asks
  for smaller pages.
- A page link carries the place of the last record read, not a count to skip, so
  records added or changed while a consumer is reading do not make it repeat or
  miss one.
- Times are served to the millisecond, and compared, sorted and paged at the
  millisecond, so a filter on a served time finds its record. Stored times keep
  their full precision.
- `contains`, `startswith` and `endswith` are not supported. RESO's tool treats
  them as optional.

**Lookups.** StandardStatus, PropertyType, MemberStatus, OfficeStatus, and the
feed's one media category and resource name are fixed lists and are given as the
standard values they are. City, county, state and media type are whatever served
records hold: the Lookup resource lists the values found in served records only.
A found state is called a standard value only if it is a real postal
abbreviation; cities, counties and media types are given as local values, with no
claim that they are standard.

**Who may read.**

- Staff who hold "Manage data access" add a named data consumer and are shown its
  bearer token once. Only a hash is stored. A token can carry an expiry and can be
  revoked, and is then refused from the next request.
- A member's sign-in opens nothing in the feed, and a token opens nothing else.
- Photos are fetched from the address in `MediaURL` with the same token. That
  route serves photos only.
- Every request is logged with the consumer, what was asked, and how many records
  were returned. A consumer is limited to 1,200 requests a minute.

**Keeping a copy: the log of changes.** A reader that holds its own copy of a
feed keeps it true by following `EntityEvent`, which is RESO's resource of that
name (its proposal RCP-27, version 1.0.0). Each row has three fields:

| Field | Holds |
| --- | --- |
| EntityEventSequence | A whole number. Each row's is higher than every row's before it |
| ResourceName | Property, Member, Office or Media |
| ResourceRecordKey | The key of a record that was made, changed, or entered or left this feed |

What a reader does:

1. **The first time,** read the log from its beginning,
   `EntityEvent?$filter=EntityEventSequence gt 0`, following each
   `@odata.nextLink`. On an installation that had records before it had the log,
   the log begins with one row for each record the feed carried then, so this
   reaches everything.
2. **For each record named,** fetch it by its key, for example
   `Property('…')`. Several can be asked for at once with `or`, up to 50
   comparisons in one `$filter`: `ListingKey eq '…' or ListingKey eq '…'`. Follow
   every `@odata.nextLink` before deciding what was not given.
3. **If the record is given, keep it** in place of the copy held. **If it is not
   given** (a read by key answers 404; a read of several leaves it out), it is no
   longer this feed's: **remove the copy.** When a listing is removed, remove the
   photos held for it as well, by their `ResourceRecordKey`.
   Removing means everything held: image files already downloaded, and any
   page or search index built from the record. The same holds when a record is
   given with less than before, such as a listing whose address its seller has
   since withheld: what is given replaces what was held, and the old address and
   map position are not kept.
4. **Remember the highest number read.** Next time, ask for the rows after it:
   `EntityEvent?$filter=EntityEventSequence gt 1234`.

What can be relied on:

- **A number is given once and never changes,** and asking for the same number
  always gives the same record name and key.
- **No row ever appears below a number already read.** A row is given its number
  only once the change it records is complete, so a change that took long to
  finish is not numbered beneath one that finished first.
- **A row is written with the change itself,** whatever made the change: an agent,
  MLS staff, an import, or OSMLS marking a listing Expired.
- **A reader is given the rows for its own feed.** It is told of a record that
  was in its feed before a change or is in it after, and of no other. So it is
  told when a listing it held is withdrawn, and is never told of one that was
  never in its feed.
- **Agents, offices and photos are named when their listing takes them in or
  out.** In the public display feed an agent and an office are there only while
  they have a listing there. When a listing enters or leaves, the log names its
  agent and office, then the listing, then its photos.

What a row does not say, and what the log does not cover:

- **Not what changed, and not whether the record is gone.** A reader finds out by
  fetching. A record that has left a feed answers exactly as a key that never
  existed does.
- **Several rows may name one record.** Fetching it once, after reading them all,
  is enough. Rows are kept for now; a later version may drop a row once a later
  one names the same record, as RESO's proposal allows, so a reader should not
  depend on seeing every one.
- **Days on market and cumulative days on market are not in the log.** They are
  worked out when a response is made and change with time, with a market-time
  settings change, and with a relisting-link correction. None of those changes a
  listing, so none writes a row. A reader that keeps the two figures reads its
  listings again to refresh them, as often as it needs them current: once a day
  is enough for the passing of time. Everything else on a record is kept true by
  the log alone.
- **The feed's own description** (its metadata, and the Field and Lookup
  resources) changes with a new version of OSMLS, not through the log.
- **Documents are never named.** A listing's documents are kept beside its photos
  and are not part of any feed, and no row is written for one.

How this is checked: an automated test keeps a reader that uses only the two
steps above, the log and fetching by key, through a listing being entered,
changed, given and losing photos, having its address withheld, being withdrawn
from public display and returned, and being canceled. After each, the reader's
copy is compared with everything its feed carries, for both feeds, and must be
equal. The comparison leaves out the two market-time figures, for the reason
above. RESO's certification tool has not been run against this resource.

**Polling by time still works,** and does less. Complete synchronization is not
promised to a reader that only polls.

- A consumer that polls on `ModificationTimestamp` receives every record whose own
  stored fields changed. Listings and offices are never deleted.
- **It is not told when a record leaves its feed:** a listing that moves to a
  status the feed does not carry, one its seller withdraws from public display,
  or an agent made MLS staff. Only the log of changes reports those. A consumer
  that does not follow the log reconciles by reading the feed's current keys and
  treating those it no longer finds as gone.
- **Days on market** and cumulative days on market are worked out when a response
  is made. They change with time, with a market-time settings change, and with a
  relisting-link correction, none of which moves a listing's timestamp. A consumer
  that keeps them reads its listings again to refresh them.
- Filtering or sorting on those two figures works them out for every listing in
  the feed first. That is correct and it is not cheap; on a large MLS it would
  need its own design.
- **Photos.** Adding or removing a photo moves its listing's timestamp, so a poll
  reports the listing, and reading it with `$expand=Media` gives its photos as
  they now are. A removed photo's own record is simply gone.

**RESO's certification tool.** RESO publishes the tool it certifies with
(`@reso-standards/reso-certification`). It was run from outside this repository
against a local instance on 2026-11-20, version 0.13.1. None of RESO's files are
in this repository. The runs below are of the feed as it was then. They do not
cover what was added since: the EntityEvent resource, the two yes-or-no fields
for a seller's instructions, and keys that are numbers. OSMLS is not certified.

| Run | Web API Core 2.1.0 | Data Dictionary 2.1 |
| --- | --- | --- |
| First, on the first working feed | 67 passed, 11 failed, 87 skipped | Metadata validation failed with 12 issues; records not reached |
| Final, on commit `6b92774` | 153 passed, 0 failed, 173 skipped; 18 optional scenarios not supported | 6 steps passed, 1 skipped; 756 records replicated and validated in strict mode; 49 warnings |

The final run tested the feed's code as it stood at commit `6b92774`. The only
change after it in the pull request that added the feed is this paragraph and the
table row above.

What the first run found, and what was done:

- A next-page link was returned when the records asked for had all been given (3
  failures). Fixed.
- A filter on a served time did not find its own record, because of the
  millisecond difference above (6 failures). Fixed.
- Days on market could not be filtered on (2 failures). They now can.
- `LivingArea` was declared as a whole number and is a decimal in the Data
  Dictionary. Fixed.
- Eleven fields that hold one of a list of values did not say so, and there was no
  Lookup resource. Built.

What the final run does **not** show:

- **It is not a certification**, and its report says it is not eligible for one.
- **Variations were not checked.** That step sends the feed's field and value names
  to RESO's service and needs RESO credentials. It was skipped, so whether any
  local name is too close to a standard one is unknown. A run that skips it cannot
  be certified.
- **HTTPS was not tested.** The specification requires HTTPS with TLS 1.2 or later.
  OSMLS serves plain HTTP and expects a deployment to put TLS in front of it. The
  tool was run against a local instance, not against the hosted demonstration.
- **The data was synthetic and small**: the seeded demo listings, with placeholder
  photos added by `pnpm feed:fixtures`. Certification samples up to 100,000 records
  per resource.
- **Skipped scenarios are not passes.** The tool records no reason for a skip. By
  their names, the 173 are scenarios for a data type or expansion a resource does
  not have (a decimal filter on Member, for example), and for forms the feed does
  not use: OData enumeration types and multi-valued lookups. The feed has no
  multi-valued lookup at all, so those are untested, not passed.
- **The 49 warnings** are suggested maximum lengths and precisions that the
  metadata does not declare.
- The first run's Data Dictionary step was made with a 1,000-record limit and
  without strict mode, to survey everything at once; the final run used neither.

Not included: writing through the API, feeds with differing field
sets, file export, imports, webhooks, and a hosted instance.

## Feeds and file export

A second feed, one feed for each data consumer, and exporting search results to
a file.

**Feeds.** A feed is what one kind of data consumer may read. Each is written out
by hand in [src/lib/rules/data-exchange.ts](../src/lib/rules/data-exchange.ts), beside
the allowlist, and can only narrow it: it names fields that are on the allowlist,
may add a condition on which records it carries, and may give less than a stored
value. A test fails if a feed names anything that is not on the allowlist.

| | Full | Public display |
| --- | --- | --- |
| Listings | Every status. Not a listing filed for its brokerage alone | Active, Active Under Contract, Pending, Closed, and not one its seller has kept from public display |
| Property | Everything on the allowlist | Keys, listing number, status, type, list price, sale price and date, address, city, state, ZIP code, bedrooms, bathrooms, living area, lot size, year built, public remarks, last change, the map pin (latitude and longitude), and whether the seller lets the address be shown |
| Left off Property | Nothing | Parcel, county, original list price, days on market, street parts, contract and on-market dates, other timestamps |
| Member | Agents, with member ID and status | Agents who have a listing in this feed: key, name, office |
| Office | With office ID, status, phone, city, state | Offices that have a listing in this feed: key and name |
| Media | Photos of listings in this feed | Photos of listings in this feed |
| EntityEvent | The log's rows for this feed | The log's rows for this feed |

- **The map pin is in both feeds.** The public display feed gives a listing's
  latitude and longitude exactly as its agent saved them, so a consumer can map a
  listing without working out a place from the address. A pin can mark a spot the
  address alone does not, such as one building on a long road, and every consumer
  of this feed receives it for every listing the feed carries, sold ones included.
  A listing with no pin is still in the feed, with neither value. This is the one
  thing the feed has that a client copy does not (decided 2026-11-29); a printed
  or shared client copy is unchanged.
- **"Public display" is what the narrower feed is meant for.** It is still read only
  with a token, and being in it does not by itself mean a consumer may publish a
  listing: that is between the MLS and the consumer.
- **Everything follows the feed.** A consumer's metadata, Field and Lookup
  resources, responses, query options, expansions, reads by key, and photos all
  answer for its own feed. A field or record outside it does not exist for that
  consumer. Lookup values found in data come only from records in that feed.
- **Sale details only for sales.** In the public display feed, a sale price and date
  are given only for a Closed listing, as on a client copy. A filter or a sort sees
  what a response would give, so a figure that is not served cannot be found by
  asking about it.
- **A seller's instructions.** A listing records whether its seller lets it be
  shown to the public at all, and whether its address may be. The full feed
  carries both as the Data Dictionary's `InternetEntireListingDisplayYN` and
  `InternetAddressDisplayYN`, with the whole record: a reader of the full feed
  must not display what they say no to. The public display feed does not carry a
  listing its seller has kept from public display. Where the address alone is
  withheld it carries the listing with no address and no map pin, the ZIP code
  without its last four digits, and `InternetAddressDisplayYN` as false to say
  why. The city and state stay. As with a sale price, a filter, a sort or a
  count sees only what a response would give. OSMLS cannot remove an address that
  was typed into the public remarks.
- **Leaving a feed.** A listing that moves to a status its feed does not carry, or
  that its seller withdraws, stays in the database and leaves that feed, taking
  its photos with it, and its agent and office too if it was their only one there.
  The log of changes reports each of these to a reader that follows it ("Keeping
  a copy", above). Polling by time cannot. A listing entering the feed is a change
  to it, so both report it.
- **One feed for each consumer.** Staff choose the feed when adding a data consumer;
  nothing is chosen for them. It is not changed afterwards: to change it, revoke the
  consumer and add another, so a token never changes what it can read. Each request
  is logged with the feed that answered. On upgrade, existing consumers are on the
  full feed, which is what they already read.

**File export.** From a search, a member exports the listings found as a CSV file:
a header row, then one row for each listing, and nothing else.

| Kind | Columns, in this order |
| --- | --- |
| Client export | ListingId, StandardStatus, PropertyType, ListPrice, ClosePrice, CloseDate, UnparsedAddress, City, StateOrProvince, PostalCode, BedroomsTotal, BathroomsTotalInteger, LivingArea, LotSizeAcres, YearBuilt, PublicRemarks, ListAgentFullName, ListOfficeName |
| Agent export | The client export's columns, then OriginalListPrice, CountyOrParish, ParcelNumber, DaysOnMarket, CumulativeDaysOnMarket, BuyerAgentFullName, BuyerOfficeName |

- **The client export is a client copy as a file**: the same rule builds it, so it
  holds the four client-copy statuses, and a sale price and date only for a sale.
- **Never in a file**, of either kind: showing instructions, lock box details,
  documents, history, flags, keys, and photo addresses. That is stricter than a
  printed agent copy, which gives showing details to members allowed to see them: a
  file travels further than a page.
- **Which listings.** An export is made from the first 100 listings of a search, in its
  order, and no others. The search page counts every match and lists them all; the
  export says whether there were more than it read, without saying how many. For a client export, listings in
  other statuses are then left out, so it can hold fewer than 100 while more
  eligible listings lie beyond the first 100.
- **What is disclosed.** Before the download, the export page states how many
  listings the file holds, how many were left out of a client export for their
  status, and, when the search was cut off, that the rest were not considered and
  how many there were is not given. The file's name gives its kind, the number of
  listings, and the date.
- **Who.** Any active member. Each download is recorded with who, when, which kind,
  the search, and those figures. Looking at the export page records nothing.
- **Safety.** UTF-8. Text a spreadsheet would run as a formula is given a leading
  apostrophe so that it is shown and not run.

**RESO's certification tool, on each feed.** Run locally on 2026-11-20, version
0.13.1, on the code at commit `3cb4a58`, with the same limits as before: not a
certification, variations not checked, plain HTTP, and small synthetic data.

| Feed | Web API Core 2.1.0 | Data Dictionary 2.1, strict |
| --- | --- | --- |
| Full | 153 passed, 0 failed, 173 skipped; 18 optional scenarios not supported | 6 steps passed, 1 skipped; 756 records; 49 warnings |
| Public display | 147 passed, 0 failed, 179 skipped; 18 optional scenarios not supported | 6 steps passed, 1 skipped; 570 records; 32 warnings |

These figures are from 2026-11-20 and have not been rerun since. On 2026-11-29 the
public display feed gained two fields, Latitude and Longitude, both already in the
full feed that was tested then; the tool has not been run against the public
display feed as it now is.

The six scenarios the public display feed skips and the full feed passes are the
lookup tests on Member and Office. In that feed neither resource has a field that
holds one of a list of values, so there is nothing for those tests to run on: they
are tests that do not apply, not failures and not passes. A feed's fields are a
disclosure decision and are not widened to make a test run.

Not included: feeds defined by staff, a choice of fields for one consumer, exports
of collections or single listings, other file formats, scheduled or emailed exports,
and an exact count of a search that was cut off.

## Importing new listings

Staff who hold "Import listings"
load new listings from a CSV file, at **Administration**, then **Imports**.

**What it cannot do.** OSMLS can support evaluation and new listing entry, but
this importer cannot migrate an existing MLS's historical records. It cannot bring
in closed or ended listings, past status or price changes, or earlier dates, and it
never changes a listing that already exists. Migrating a real MLS's history is
deferred; it would need rules written against that MLS's own data.

- **Each imported listing is an ordinary new listing.** It is checked by the entry
  form's own validation, starts as Coming Soon or Active, is dated when the import
  is committed, and gets the ordinary first history entry. There is one place a
  listing is created, used by the entry form and by an import alike.
- **The file.** CSV, UTF-8, a header row, up to 500 rows. Each column is named
  exactly as the Data Dictionary field it fills: the fields of the entry form, plus
  `ListAgentMlsId` (the listing agent's member ID) and `SourceListingId` (the
  listing's identifier where it came from). There is no mapping screen. A column
  that is not on the list, a column given twice, or a required column missing
  refuses the whole file, so nothing is silently ignored. Photos, documents and
  listing numbers are not imported.
- **When the agreement ends.** `ExpirationDate` must be in the file, and each row
  needs a date after its contract date and still to come, as a listing entered by
  hand does. A file made for an earlier version has to have the column added.
- **Bedrooms and bathrooms.** Both columns must be in the file. A blank is refused, with
  the reason, for every type except Land; write 0 where there are none. Earlier versions
  quietly took a blank as 0.
- **Not carried.** Described fields, such as garage spaces and association fees, are not
  columns of an import.
- **The listing agent.** Staff import on behalf of agents. Each row names its
  agent, who must be an active agent in an active office. The listing is that
  agent's, and its history records the staff member who imported it, the import,
  and the row.
- **Preview, then commit.** Uploading creates nothing. Staff see what each row
  would do: be created, be refused and why (every problem, not only the first), or
  be left out as a possible duplicate. A file with refused rows can still be
  committed.
- **A commit creates exactly the rows the preview accepted, or nothing.** Every row
  is judged again when the import is committed, inside one transaction. If a row
  that was going to be created no longer passes (its agent was suspended, say),
  nothing is created and the preview is brought up to date. A row the preview did
  not accept is never created, even if it would pass by then. A preview is
  committed once.
- **Duplicates.**

  | Case | What happens |
  | --- | --- |
  | The same source identifier twice in one file | Both rows refused |
  | A source identifier already imported from the same source | Refused, so a file loaded twice creates nothing the second time |
  | Two rows of one file for the same property | Both left out |
  | The same property as a listing that has not ended | Left out |

  The source's name is compared without regard to capitals or spacing. "The same
  property" is the parcel and address matching used for days on market, with its
  limits: a property typed differently is not recognised.
- **Imports and hand entry take turns.** Creating a listing first takes a lock on
  the property it is for, whether from the form or from an import, so a listing
  entered by hand cannot arrive between an import's check and its write. Nothing
  else about hand entry changes: an agent can still enter another listing for a
  property that has one.
- **What is kept.** The record of an import is permanent: who, when, the source,
  the file's name and hash, each row's outcome, and the listing each created. What
  the rows held is not kept once the import is committed. A preview that is not
  committed can no longer be opened or committed after 24 hours; what it held is
  deleted by the next run of the scheduled command (`pnpm alerts:send`), so it can
  remain stored, unreachable, until that runs.
- **Alerts.** Imported listings are new listings, so they appear in saved-search
  activity and alerts like any other.

Not included: updating existing listings; migrating history, closed listings or
earlier dates; importing photos, documents, members or offices; writing through the
API; scheduled imports; a column-mapping screen; and Excel files.

## Taking everything out: the full export

An MLS that stops using OSMLS takes everything it put in with it. One command writes
every table as a CSV file, with the photos and documents beside them and a description
of all of it, into a folder that other software can read without OSMLS.

**What this does and does not show.** It is proved in the test suite. The demonstration
data, and then everything the browser tests leave behind, is exported, checked, loaded
into an empty database and compared with the original, table by table and value by
value; and the same files were read once by hand with two readers that are not part of
OSMLS. That shows nothing is lost on the way out. It does not show that any other
system can take the records in: no one outside the project has read an export.

A copy of the Las Vegas demonstration data was exported and checked. It was also run
at a larger size, twice, on one laptop: 30,000 invented listings with their history, 1,000
members and 300,000 stand-in photo files, 12 GB in all. The export took about five
minutes and used under 1 GB of memory, and its check took about one minute, each time.
Both runs were on one fast machine doing nothing else, with files far smaller than real
photographs. It shows the export is not limited to a small MLS. It is not a measure of
what a working MLS would see.

```bash
pnpm export:all ../osmls-export                                    # a new folder under ../osmls-export
pnpm export:check ../osmls-export/export-20270101T010203Z-ab12cd   # is it whole? Needs no database
```

In an installation made by the [installation guide](installation.md), the same command
runs inside Docker, as a restore does:

```bash
mkdir -p ../osmls-export
docker compose run --rm -v "$PWD/../osmls-export:/to" app pnpm export:all /to
```

**What is in an export.** One folder:

| | |
| --- | --- |
| `README.md` | What every file, table and column is, written for someone who has never seen OSMLS |
| `manifest.json` | The same for a program: each table's file, columns and number of records, and the size and hash of every file |
| `tables/` | One CSV file for each table: listings in every status, their history, members, offices and brokerages, drafts, saved searches and collections, settings with their earlier versions, flags, the record of what was done to each account, and the logs |
| `files/` | The photos of listings and drafts, and under `documents/` the documents of listings |

**An export describes itself.** Its `README.md` is the full description, and is written
from the database the export was made from, so it is never out of date: how a value
is written, how records refer to one another, which file a photo's record means, and
what each column is. This guide does not repeat it.

- Every value is inside quotation marks. Nothing at all between two commas means the
  field was never filled in; an empty pair of quotation marks means it was filled in
  and is empty.
- Each value is the text PostgreSQL gives for it, so nothing is rounded: times are in
  UTC, and a price keeps its two decimal places.
- Listing, member, office, media, history and saved-search tables use Data Dictionary
  2.1 names, as the rest of OSMLS does. That is a naming convention, not a
  certification.

**What is left out, on purpose.** What opens the installation the export came from and
is of no use anywhere else: passwords, two-step secrets and recovery codes, face or
fingerprint sign-in keys, open sessions, one-time links not yet used, and the hashes of
feed readers' and client links' keys. The export prints the list when it runs, and
each export's `README.md` gives it with the number of records left out. Members set a
new password wherever their records go next. The record of each member, of each
sign-in and of each change to an account is exported.

- **Every table and column is decided by name.**
  [src/lib/rules/full-export.ts](../src/lib/rules/full-export.ts) lists each one as
  exported or left out, with the reason. A table or column added to OSMLS is neither
  until it is named there, and the export refuses to run until it is.
- **The list of addresses that asked for no more email is exported, and cannot be used
  alone.** It holds keyed hashes. Testing an address against it needs the
  installation's `BETTER_AUTH_SECRET`, which is in the settings file and never in an
  export.

**It is the MLS's own copy of everything, confidential or not.** Where these guides say
something is in no export, such as the date a listing agreement ends, they mean the
files members export from a search. Those are unchanged. The full export is made by
whoever runs the installation, and holds all of it.

**It is not a backup.**

| | A backup | A full export |
| --- | --- | --- |
| For | Carrying on with OSMLS | Going elsewhere |
| The database | PostgreSQL's own dump | A CSV file for each table |
| Sign-in secrets | Included | Left out |
| OSMLS can restore it | Yes | No |
| Scheduled, kept and pruned | Yes | No: it is made when asked for |

An export begins as a backup does, from one snapshot of the database and the files that
snapshot refers to, so it is a state the system was actually in, and OSMLS stays in use
while it is made. It is complete or it does not exist: one that fails part-way leaves
nothing behind.

**Checking one.** `pnpm export:check` reads only the folder. It fails if a file is
missing or altered, if a table's file does not hold the records its manifest says, or
if a table the database held is neither in the export nor named as left out. Whoever
is given an export can also check it without OSMLS: its `README.md` says how.

All of that is checked against the export's own manifest, so a folder and its manifest
changed together would still agree. The export command therefore prints the SHA-256
hash of the manifest when it finishes, and the check prints it again. Send that hash
to whoever receives the export by some other route than the folder, so that they can
compare.

**Keep it as safe as the MLS itself.** An export holds everything, confidential details
included: when each listing agreement ends, who reported a listing, private drafts and
documents, and the record of every sign-in. It is not encrypted.

Not included: taking an export into OSMLS or into any other system; converting to
another vendor's format; scheduled, partial or encrypted exports; and a screen for
staff. The command is the operator's.
