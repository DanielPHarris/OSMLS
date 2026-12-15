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

- **Expiration date, with automatic expiry.** Today an agent marks a listing Expired by
  hand. A date on the listing would let OSMLS do it, and remind the agent first.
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

## Brokerages and authority

- **Who holds a listing, who services it, and where they work, kept apart.** Who holds
  the listing agreement differs by place, and it is not always settled by which office
  the agent is in. OSMLS should record these as separate facts and leave what follows
  from them to the MLS. It should not write any state's law into the code.
- **Broker access.** A broker or office manager able to work on the listings of their
  office or brokerage. Colleagues can read more today, but only the listing agent and
  MLS staff can edit.
- **Reassigning a listing** to another agent of the same brokerage, and a controlled
  step, with its reason or paperwork recorded, for moving one between brokerages.
- **What happens when an agent moves.** Their listings stay with the old office today
  and they stay the listing agent. Moving between two branches of one brokerage and
  leaving for another brokerage may need different treatment.
- **Acting for someone else.** An assistant, or MLS staff, working on an agent's behalf
  under their own sign-in, with the record showing both people.
- **Teams.**
- **Approval before publication,** where a brokerage or MLS wants it.

Open question: does the MLS set these permissions for everyone, or does it set limits
within which each brokerage decides? Start with a few fixed roles. Nothing so far
justifies a general permission editor.

## Search

- **Search by any field.** Property type and described fields can be searched since phase 6
  of the roadmap; the fields OSMLS began with still have criteria written by hand. Each
  described field adds a box to the page, so an MLS with many needs a way to choose which to
  search. If every field is described once, as
  [additional listing fields](additional-listing-fields.md) proposes, search could offer
  each suitable field according to its type, and only to people allowed to see it. That
  covers property type, living area, lot size, year built, agent, office and features
  without a separate feature for each. A hidden value must not be discoverable through a
  filter or a count, and "unknown" must not be treated as "no".
- **Several cities or ZIP codes at once.**
- **All results.** Search shows the first 100 and does not count the rest. Add paging
  and a total.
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
- **More about a sale.** The buyer's agent and office, concessions and type of
  financing. Only the closing price and date are recorded today.

## Compliance

- **Reminders before a rule is broken,** for example when a listing is about to expire
  or a pending sale has passed its expected closing date.
- **Automatic checks** that point staff to likely errors. Flags come only from members
  today.
- **Emails when a flag is raised or closed.**
- **Violations and fines** (deferred in elaborate form).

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

- **A complete, documented export:** listings in every status, history, photos,
  documents, members, offices and settings. A backup already holds the database with
  its photo and document files, but leaves out the installation's configuration, and is
  made for restoring OSMLS, not for reading by other software.
- **Moving an installation to another host,** tested from end to end.
- **Bringing in an existing MLS's records** (deferred): history, closed listings,
  members, offices, photos, saved searches. Formats differ, so the conversion itself is
  better built against a real MLS's data. What OSMLS can do earlier is leave room for
  it, for example by keeping a listing's original number and dates.
- **Checking a move:** what came across, what did not, and why.

## Asking in plain words

- **Plain-language search** (deferred, as an AI assistant). Turn a sentence into the
  ordinary search criteria and show them, so the person can check and change them.

See also [assisted listing entry](assisted-listing-entry.md).
