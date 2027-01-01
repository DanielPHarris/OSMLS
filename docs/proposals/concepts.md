# Concepts

**Status: Concept, every entry.** Not on the roadmap. Written 2026-12-15.

Ideas worth keeping that have little or no design yet. They came out of comparing what
OSMLS does with the everyday work of an MLS. An idea that gets worked out moves to its
own document and its row in the [index](README.md) changes.

The order here is not a priority. Being listed means only that the idea is remembered.

Entries marked **(deferred)** are on the list in section 4 of the
[charter](../../CHARTER.md#4-deferred), so building one needs the maintainer to change
that first.

## Before building any of these

OSMLS is meant to stay small. Each idea has to earn its place:

- Does a working MLS need this?
- Is there a simpler way to solve the same problem?
- Does OSMLS have to provide it, or only make it possible for another product to?
- What would it cost to maintain?
- Would leaving it out now make it expensive to add later?

## Listing management

- **Expiration date, with automatic expiry.** Implemented (charter, phase 10): a
  confidential date on every new listing, expiry by rules the MLS sets, and a warning to
  the agent first. Still an idea: a short time in which an agent can bring back their own
  expired listing, which several MLSs allow for a few days.
- **Photo order and main photo.** Photos stay in the order they were uploaded.
- **Photo captions.**
- **Co-listing agent.** A listing has one agent and one office today.
- **Duplicate warning on entry by hand.** Imports check for an existing listing of the
  same property; the entry form does not. A property can legitimately be listed twice,
  so this should warn and not refuse.
- **Copy an earlier listing.** Saves typing, and can carry old mistakes forward. Copied
  values should be confirmed again, as in
  [private listing drafts](private-listing-drafts.md).
- **Open houses.** Dates and times on a listing, searchable by members.
- **Virtual tours and floor plans.** A link may be enough.

More fields, and rules that differ by property type, are covered in
[additional listing fields](additional-listing-fields.md) and
[configurable listing fields](configurable-listing-fields.md).

## Property identity

- **A property apart from its listings.** A house sold five times has five listings and
  one history. OSMLS has no lasting record of the property. Entry, import and the
  days-on-market figures each work out for themselves whether two listings are for the
  same place, from the parcel number or the address. One shared answer could serve all
  three, and help with property history and faster entry.

  What to settle first: units that share an address, parcels that are missing, split or
  combined, and facts that were true of an earlier listing but no longer are. An old
  fact must never become a current one without being confirmed. The data feed follows a
  standard built around listings, so a property record would sit beside the listing and
  not replace it. RESO publishes a parcel identifier standard worth reading before
  inventing one.

## Rules as settings

- **Which status changes an agent may make,** as a setting. They are in program code, and
  an MLS whose policy differs needs a developer to change them. Phase 10 made the first
  rules settings (when a listing expires) by the means already used for days on market:
  a screen, a reason, and a new version for each change. A rule becomes a setting when
  MLSs are found really to differ on it.
- **Days on market worked out under the rule of the time.** Changing those settings
  recalculates every past figure. Some MLSs may need a past figure to stay as it was.

## Brokerages and authority

Much of this section was built in phase 11 of the roadmap (2026-12-19): a brokerage is a
record and each listing names the one that holds it; a responsible broker, managers and
administrators work on the listings their position reaches; a listing is reassigned
within its brokerage or transferred to another on recorded authorization, and never
moves by itself, whether its agent leaves or its office changes brokerage; an agent can
have an assistant, with the record showing both people; and who may make each status
change is the MLS's setting. The [administration guide](../administration.md) describes
them. What is left:

- **Brokers appointing their own people.** MLS staff put people into positions today.
  A responsible broker naming their own managers and administrators is not built.
- **Brokers releasing and accepting a transfer themselves.** MLS staff make a transfer
  between brokerages, recording who authorized it. Whose word is enough differs by MLS,
  so OSMLS records it and does not decide it.
- **Telling MLS staff when a brokerage has no responsible broker able to act.** A
  suspension is never held up, so a brokerage can be left with nobody answering for its
  listings until staff notice. Expiry notices then go to no one.
- **Bringing back an expired listing.** Closed, canceled and expired listings are changed
  only by MLS staff, whatever the status-change setting says.
- **An MLS's own names for statuses.** The setting is by standard status.
- **A broker's view of a listing's change history,** which is for MLS staff today.
- **An assistant entering a new listing** for their agent. An assistant works on
  listings the agent already has.
- **Teams.**
- **Approval before publication,** where a brokerage or MLS wants it.

Open question, partly answered: the MLS sets these permissions for everyone, through
three fixed positions and two settings. Whether each brokerage should decide within
limits the MLS sets is still open. Nothing so far justifies a general permission editor.

## Search

- **Search by any field.** Since phase 7 of the roadmap, every searchable described field is
  offered in a list of filters, as are living area, lot size and year built. The fields
  OSMLS began with still have criteria written by hand. If every field is described once, as
  [additional listing fields](additional-listing-fields.md) proposes, search could offer
  each suitable field according to its type, and only to people allowed to see it. That
  covers agent, office and features
  without a separate feature for each. A hidden value must not be discoverable through a
  filter or a count, and "unknown" must not be treated as "no".
- **Several cities or ZIP codes at once.**
- **Radius search.** Comparables can already measure distance; search cannot.
- **Drawing an area on the map.** Useful where a circle or a rectangle cannot describe
  what a buyer wants. Decided by the maintainer on 2026-12-15: important, but later, and
  not needed for a first real release.
- **Finding a property's position from its address,** with correction by hand. Pins are
  placed by hand and are optional, and a listing without one is missing from map
  results. Any outside service should be replaceable.
- **Words in the remarks,** days on market, and a choice of result columns.
- **Saved searches that survive field changes.** If a field changes or is retired, tell
  the owner which of their searches are affected.

## Clients

Buyers already get listing alerts from consumer sites, which get their listings from
MLSs. So the first question for each of these is whether OSMLS should provide it or
supply good data to products that do. Decided by the maintainer on 2026-12-15: automatic
client emails are important, but later.

- **Client contacts,** with searches saved for a client. What happens to them when an
  agent changes brokerage is open.
- **Automatic emails to a client** when a listing matches. Alerts go to the member today.
- **Client portal, favorites and feedback** (deferred).
- **Whether a client opened what was sent.** Weigh the client's privacy.
- **Showing requests and scheduling** (deferred). Connecting to an existing product may
  be enough.

## Market information

- **Comparative market analysis presentations** (deferred).
- **Market statistics and inventory reports** (deferred as dashboards).
- **Hot sheet.** Recent changes across the market. Saved-search activity does part of
  this now.
- **More about a sale.** The buyer's agent and office are recorded since phase 10 of the
  charter. Still ideas: concessions and type of financing. They would suit described
  fields an MLS switches on, which needs a described field that is asked at closing and
  not at entry.

## Compliance

- **Reminders before a rule is broken.** A listing about to expire has one since phase 10.
  Still an idea: a pending sale past its expected closing date. An agreement ending is a
  fact and can be acted on; a closing is an event, and should be asked about, never
  assumed.
- **Automatic checks** that point staff to likely errors. Flags come only from members
  today.
- **Emails when a flag is raised or closed.**
- **Violations and fines** (deferred in elaborate form).
- **Rules applied the same way to everyone.** Checks run on every listing; a consequence
  follows from a published schedule and not from a member of staff's choice; staff cannot
  quietly set one aside; an exception needs a named person with authority and a written
  reason; whoever reviews a dispute need not be shown who it concerns; and dismissals,
  reclassifications, extended deadlines and exceptions can all be seen together, so a
  pattern shows. What it depends on, and should be kept in mind when the related work is
  designed: recording who or what took each action, telling an automated action from a
  person's, keeping each version of a rule with its date, and giving authority to a role
  and not to a job title. Phase 10 laid the first three for one rule: a listing OSMLS
  expires is recorded as its own act, under a rule named in words, with the version of
  the settings it came from.

Fair-housing safeguards are not an idea on this list. The charter makes them a
requirement.

## Distribution and connections

- **Keep a listing off public sites, and separately, hide its address.** The public feed
  leaves listings out by status only. Removing one has to reach whoever already has a
  copy, photos included.
- **Sending listings to portals directly.** The data feed may be enough.
- **Accepting listings from other software.** The feed is read-only. Every way in would
  need the same checks and history as the entry form.
- **Entering a listing once for two neighboring MLSs,** with each asking only for what
  its own rules add.

## Running an installation

- **Starting without demonstration data.** The first administrator is created only by
  the demo seed. A new MLS needs a clean way to begin, and a guide to installing for
  real use.
- **Two-step sign-in.**
- **Password reset without staff.**
- **Members keeping their own profile up to date.**
- **An installation's name and branding.**
- **Off-site backups,** and a rehearsed recovery on another machine.

## Moving in and moving out

An MLS should be able to replace its technology provider without having to replace its technology.
Leaving OSMLS should be as easy as joining it.

- **A complete, documented export** is built (charter, item 15): listings in every
  status, history, photos, documents, members, offices and settings, as files other
  software can read, with a description of every table and column. It is separate from
  a backup, which is made for restoring OSMLS.
- **Moving an installation to another host.** A guide is written, and was followed
  between two installations on one computer by those who wrote it (charter, item 15).
  It has not been tried on another host, or by anyone else.
- **Bringing in an existing MLS's records** (deferred): history, closed listings,
  members, offices, photos, saved searches. Formats differ, so the conversion itself is
  better built against a real MLS's data. What OSMLS can do earlier is leave room for
  it, for example by keeping a listing's original number and dates.
- **Checking a move:** what came across, what did not, and why.

## Asking in plain words

- **Plain-language search** (deferred, as an AI assistant). Turn a sentence into the
  ordinary search criteria and show them, so the person can check and change them.

See also [assisted listing entry](assisted-listing-entry.md).
