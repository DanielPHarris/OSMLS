# Agent workflows

What agents do in OSMLS: enter and change listings, search, research the market, keep saved work, print reports, and share with clients.

[Back to the README](../README.md)

## Listings: entry, search, and history

One workflow, end to end:

1. **An agent creates a listing.** It begins as a [private draft](#private-drafts), and is
   published once every required field is there and valid. After that only permitted
   status changes are allowed. Photos can be added several at once and put in
   order; the first is the main photo, shown in search results.
2. **Another agent finds it.** Search by listing number, address, price or any other
   filter, then open the full listing. See [Search](#search).
3. **MLS staff inspect its history.** Every change records who made it, when, the
   field, and the old and new values. Staff can correct any listing, but must give a
   reason, and the correction is marked as such.

Rules behind it:

- A listing agent can change only their own listings, and not once a listing is
  Closed, Canceled, or Expired. After that, only a staff correction can change it.
- The original list price is the price a listing was first entered at, and is set
  once. If it was entered wrongly, MLS staff correct it from the listing's
  correction page, with a reason. That is recorded as a correction, not as a price
  change: the list price and the time it last changed stay as they were, and
  saved-search activity and alerts do not report a price movement.
- **Closing a sale** needs a close price, a close date, and who represented the
  buyer, one of three:
  - an agent of this MLS, chosen by typing their name. They are recorded with the
    office they are in at that moment, and the sale keeps both if they later move;
  - an agent outside this MLS, by their name and their office's name;
  - no agent.

  The listing agent may be the buyer's agent too. Members see the buyer's side on
  the sold listing and in the agent export. It is not on a client copy or in the
  public display feed; the full feed carries it (BuyerAgentKey, BuyerOfficeKey,
  BuyerAgentFullName, BuyerOfficeName; the keys only for an agent of this MLS, and
  none of the four where the buyer had no agent). Sales recorded before this was
  asked show "Not recorded" until MLS staff add it. Afterwards, like anything on a
  closed listing, it is changed only by a staff correction.
- **When the listing agreement ends.** Every new listing says so, by a date after
  the agreement began and still to come. It is confidential:
  - Only the listing agent, the responsible broker and managers whose position
    reaches the listing, and MLS staff are shown it. Colleagues in the same
    office are not, nor is an administrator, nor the agent's assistant, nor an
    agent who has since left the brokerage.
  - It is kept apart from the rest of the listing, so it is not in search, reports,
    client copies, members' exports or either data feed, and cannot be searched or
    sorted by. It is in the installation's backups and in a
    [full export](data-exchange.md#taking-everything-out-the-full-export), which are the
    MLS's own copies of everything.
  - The listing agent can move it later, to extend the agreement. Moving it
    earlier, or any other exception, is a staff correction with a reason.
  - It can be changed and never removed. The date first given, and every change
    with who made it, stay in the listing's history, which MLS staff read.
  - A listing entered before this was asked has no date, and is not asked for one
    until someone gives it one.

- **When the agreement ends, the listing expires by itself.** At the end of the
  agreement's last day, in the MLS's time zone, OSMLS marks the listing Expired and
  it leaves the market. Which statuses this applies to is the MLS's rule
  ([administration](administration.md#listing-expiry)); as shipped, a listing that is
  Coming Soon, Active, on Hold or Withdrawn expires, and one that is Active Under
  Contract or Pending does not.
  - The listing agent is emailed beforehand, 7 days as shipped, and again when it has
    expired. To keep the listing on the market, extend the date before its last day
    is over.
  - From the end of that day the agent can no longer change the listing, its photos or
    its documents, even in the hour or so before OSMLS marks it. If the agreement was extended and the date was
    not, MLS staff put it right.
  - A listing does not go back to a status it would at once expire from. A sale that
    falls through after the agreement's date returns to Active only with a new date.
  - An agent can still mark a listing Expired by hand.
- Prices are kept to the cent. A list, close or original list price written more
  finely than that is refused, not rounded.
- An agent who has left the brokerage that holds a listing can no longer change it,
  or read what only its listing agent may read, though the listing still names
  them. Moving between a brokerage's own offices changes nothing. See
  [administration](administration.md).
- History is written in the same database transaction as the change it describes.
  The database refuses any attempt to edit or delete a history row.
- Photos and listings are visible only to signed-in, active members.

**The entry form** is one page in sections that fold. Each says how many answers it still
needs, and a box finds a question by its words. A form of more than 60 questions opens
with only the sections that need something. An MLS names its own sections
([administration guide](administration.md#listing-fields)).

**More about the property.** Some questions depend on the property type. A Residential
listing is asked its number of stories, garage spaces, bathrooms by type, and association
fees. Land is asked about association fees, and is not asked for bedrooms or bathrooms.
MLS operators can [add more](administration.md#listing-fields).

- A blank means not answered. It is shown that way, never as zero or "no".
- A listing that has not answered one of these does not match a search on it. If it fits
  everything else, it is [shown apart](#search).
- **Bathrooms by type.** The total counts every bathroom, of any size. Full,
  three-quarter, half and quarter baths can be given too. Together they cannot come to
  more than the total, and if all four are answered they must come to exactly the total.
- **Association fees.** Say whether there is an association, and give up to two fees, each
  with how often it is paid. "No" means no association; a fee of $0 means an association
  without dues.
- **Searching dues** compares them by the month, however each is paid: $300 a quarter
  counts as $100. No association counts as $0. A listing that does not say is left out.
  The monthly figure is the total of the fees reported, so a second fee nobody entered is
  not in it.
- **Land entered before this** keeps the bedroom and bathroom counts it was given, zeros
  included. OSMLS cannot tell whether a 0 was meant.
- Changing a listing's property type removes answers that do not apply to the new type.
  The form says which before you save, and the history keeps them.
- For now these answers are for signed-in members only. Reports, client pages, exported
  files, imports and data feeds do not carry them.

**A listing's change history, including a staff correction**

![Change history of a fictional listing: a staff correction with its reason, a price change, and answers given for the first time, each with who and when](screenshots/history.png)

### Private drafts

**New listing** begins a draft: an agent enters whatever is known, even one fact or a photo,
and comes back to it later under **My drafts**. Listings [imported from a
file](data-exchange.md#importing-new-listings) are created directly.

- **Only the agent who started a draft can see it,** its photos included. To anyone else,
  MLS staff among them, it does not exist. It is in no search, report, feed or member's
  export, has no listing number and no history, and adds nothing to days on market.
  Whoever runs the installation can read its database, as they can everything in it, and
  a draft is in the installation's backups and in a
  [full export](data-exchange.md#taking-everything-out-the-full-export).
- **It is saved as it is typed,** within about a second, and the page says whether it is.
  If it cannot be saved, the page says so, keeps trying, and asks before it is left.
- **Nothing typed is refused.** A wrong answer is kept as it was typed and marked. What is
  left to finish is listed, and choosing one goes to it. Files are still held to the
  limits on photos.
- **Nothing is filled in,** not even the property type or the contract date.
- **Open in two places,** changes to different answers are both kept. If the same answer
  was changed in both, neither is overwritten: the agent is shown the two and chooses. The
  same goes for the order of the photos.
- **Changing the property type loses nothing.** Answers the new type is not asked for are
  kept in the draft and named as not part of the listing.
- **A draft stays until its agent deletes it.** It is then gone at once, and its photos'
  files at the next cleanup after a backup. A backup made earlier still holds them.

**Reviewing and publishing.** Review shows the draft as other members would see the
listing, what is left to finish, and what will not be part of it. It is published from
there and nowhere else, as Coming Soon or Active; neither is chosen for the agent.

- **What was reviewed is what is published.** If anything the review shows has changed since
  it was opened, from an answer or the order of the photos to what a field or the agent's
  office is called, nothing is published and the agent is shown the draft as it is now.
- **Once.** A click repeated, or sent again because the connection was lost, finds the
  listing already made. Another device with the draft still open is told it was published.
- **By the rules of the day,** the same that any new listing is held to. A draft begun
  under older rules answers to the present ones.
- The listing takes its number, its history and its photos, in their order, at that moment.
  Time spent as a draft is in no market-time figure; from then on the MLS's
  [market-time settings](#market-research) apply.

### Who sees a listing

A seller decides how far their listing goes. The listing agent records that in
the entry form's **Who sees this listing** section, and can change it later from
the listing's edit page. Each change is in the listing's history, with who made
it and when.

| The seller's instruction | Set by | What follows |
| --- | --- | --- |
| Show it to everyone | **Seen by: Everyone**, the answer a new listing starts with | Nothing is held back |
| Keep the address off public sites | **Show the address publicly: No** | Members see the full listing. Client links, client copies, client exports and the public display feed show it with no street address and no map position, and the ZIP code without its last four digits. The city and state stay |
| Keep the whole listing off public sites | **Seen by: Members only** | Members see the full listing. It cannot be given to a client through OSMLS: no link, client copy or client export. It is not in the public display feed |
| File it with the MLS and show it to no one else | **Seen by: Listing brokerage only**, offered only where the MLS takes such listings | See below |

- **A choice takes effect at once.** A client link already sent shows the listing
  without its address, or as unavailable, the next time it is opened. Photo
  addresses saved from a link stop working with it.
- **Clients are given no sign.** A listing its seller has kept from the public is
  left out of a shared collection, a client report and a client export without a
  count or a gap. The member sees a note on screen saying how many were left out
  and why; the note is not printed and is not in the file.
- **An agent copy is unchanged.** A member can still print the full listing for
  their own use, and speak to their client about it.
- **Saving from an older page.** If someone changed who sees a listing after you
  opened its edit page, a save that would change it back is refused and nothing
  is saved. Open the listing again to see how it stands.

**Filed for the listing brokerage only.** Some MLSs let a seller file a listing
in confidence. Where this MLS does, the entry form offers the choice and asks you
to confirm that the seller has signed the instruction. A listing cannot be filed
this way, or changed to it, without that confirmation.

- **Who sees it:** people with the brokerage that holds the listing, and MLS staff.
- **No other member can see it or find it.** It is in no search, map, count,
  saved search, alert, collection, comparable or market figure of theirs, and
  opening or trying to change it answers "not found", exactly as a listing that
  does not exist would. A listing already in another member's collection stops
  showing there.
- **It goes to no feed, client link or client copy.**
- **It stays as set** until someone with authority over the listing changes it,
  including after it sells. A buyer's agent from another brokerage does not see
  it in OSMLS.
- **It does not count toward another listing's cumulative days on market,** and
  is not named there, for anyone who may not see it.

**What OSMLS cannot do.** It cannot recall a page someone already printed, saved
or copied while the listing was public. It cannot remove an address typed into
the public remarks: leave the address out of the remarks when a seller withholds
it. And a site that reads the feed removes a listing only as fast as it reads
the feed; see [the data exchange guide](data-exchange.md).

Not included: time limits or rules about held-back listings, a listing kept out
of the MLS altogether, choosing which sites or portals show a listing, and a
seller's instructions about automated valuations or visitor comments.

### Fair housing reminders

Fair housing law is about what an advertisement says of the people who might
live in a home. While you write a listing's **Public remarks**, on a draft or a
listing, OSMLS reads them for common wording of that kind. The Remarks section
says the one thing to keep in mind: *Describe the property, not the people who
might live there.*

Where it finds such wording, a **Fair housing reminder** appears under the box.
It quotes your own words, says why they may matter, and where there is
something better to write, suggests it:

> "Perfect for empty nesters" may suggest that families with children are less
> welcome. Consider describing what makes the home appealing, such as
> single-level living or a low-maintenance yard.

- **It is advice.** Change the wording and the reminder goes. Leave it and save,
  and the listing saves exactly as it always did. Nothing is stopped.
- **Nothing is kept.** OSMLS does not record that you saw a reminder or what you
  did about it, and tells no one.
- **What brings one.** Plain statements about who may or should live there:
  excluding children; saying who a home is perfect for (empty nesters, a young
  couple, a growing family); religion, race or national origin; a language
  required of a buyer or tenant; sex; disability; refusing assistance animals or
  housing vouchers; age or marital status. A stated 55+ or 62+ community may say
  it has no children.
- **What does not.** Describing the property and its location: a family room, a
  children's playroom, a nearby church or school by name, a street or
  neighborhood name, "perfect for entertaining".
- **It does not check your listing.** It knows a short list of common wordings
  and does not understand meaning. Remarks that draw no reminder have not been
  cleared, and you remain responsible for what you publish.

Your MLS may have an AI service read the remarks in place of the short list of
common wordings. If so, the Remarks section says so, and names the service,
before you type anything: what you type in the public remarks box is sent to
that service as you type it, including remarks you never save. Nothing else
about the listing is sent, but anything you type there goes with it, so leave
out names and other personal details. The reminder then appears a second or two after you
pause, points out one wording at a time, and may catch wording the short list
does not. Everything else above is the same: it is advice, nothing is kept, and
it does not check your listing.

Your MLS may have turned the reminders off, in which case none of this appears.
To report another listing's wording, flag it under **Flags** with the category
**Fair housing**.

## Search

- **One box** takes an address, city, ZIP code or listing number, in any order. Each word
  must begin a word of the address: "12 oak" finds 12 Oak St and not 312 Oakley Rd. It
  looks for what was typed, so "Street" does not find "St".
- **Filters.** Status, property type, price, bedrooms and bathrooms are always in view.
  **More filters** holds every other one, the fields your MLS has added included: type
  part of a name to find it. Results change as you choose.
- **Blank answers.** "8 matching listings" may be followed by "7 more did not answer
  Private pool". Those fit everything you asked except one question that was left blank;
  open them to see which. A listing with a wrong answer, or with two blanks, is not among
  them, and land is never said to have left out bedrooms. They are not matches: saved
  searches, alerts, reports and files leave them out.
- **Recent sales.** A closing date can be the last 30 or 90 days, or 6 or 12 months, today
  included, or dates you type. Choosing one turns the search to closed listings; taking it
  away puts your statuses back.
- **List, map or both.** The page remembers which you like, and keeps a phone's choice
  apart from a computer's. A phone shows one view at a time, with the filters in use under
  the search box and the rest behind **Filters**.
- **The total is always of everything found.** The list has 100 to a page, and
  every match is on one of them. Add ticked listings to a collection before turning the page or
  opening one; the page asks first if you have not.

### On the map

![Search page with seven fictional Las Vegas listings beside a map of their pins, one opened to show its address, price, and status](screenshots/map-search.png)

*Fictional homes with AI-generated photos and illustrative map locations, from the optional
[Las Vegas demo](../scripts/las-vegas-demo/README.md).*

- **Pin a listing.** On the listing form, click the map to place a pin or drag it to
  move it. Latitude and longitude fields show the same position and can be typed
  instead. A location is optional, but it is both coordinates or neither. Changes
  are recorded in the listing's history.
- **See results on a map.** Every match that has a location is on the map, however much of
  the list has loaded. Listings near each other are one circle with their number; select
  it to look closer, or to list those on one spot. Selecting a pin shows the address,
  price, and status, with a link to the listing. Circles and pins can be reached and
  opened from the keyboard.
- **Scrolling moves the page, not the map.** Zoom with the buttons, or by holding Ctrl (⌘ on
  a Mac) while scrolling. On a touch screen, use two fingers.
- **Search this area.** Limits results to the part of the map on screen, together
  with every other filter. The area is kept in the page address, so a search can be
  reloaded or shared with another member.
- **Listings with no location** appear in ordinary searches marked "No map location", and
  the page says how many there are. An area search leaves them out, and says how many, because they
  cannot be placed inside the area.
- **If the map cannot be loaded,** the search, the list, and the listing form all
  keep working, and the page says the map is unavailable.

Not included: drawing shapes or radius circles, turning an address into a location
automatically, boundary layers, and map areas that cross the 180th meridian.

### The map service

The map is drawn with [MapLibre GL JS](https://maplibre.org/). Where the map itself
comes from is one setting, `MAP_STYLE_URL`, which takes any MapLibre-compatible
style URL.

- If it is not set, OSMLS uses [OpenFreeMap](https://openfreemap.org/)'s public
  service, which needs no account or key. **That service comes with no availability
  guarantee and may be discontinued without notice.** It is a default for demos.
  Anyone running OSMLS for real use should choose a map tile service suited to
  their needs, self-hosted or managed, and set `MAP_STYLE_URL` to it.
- The map's credit line comes from the style (for the default: OpenFreeMap,
  OpenMapTiles, and OpenStreetMap) and is always shown in full. Keep it.
- When a member views a map, their browser requests map tiles directly from the
  map service. No listing data is sent to it.
- In the demo data, the towns are invented and pins are arbitrary points. They do
  not mark real properties.

## Documents and showing instructions

Both carry information that not every member should see, so each has access rules,
enforced on the server in one place ([src/lib/access.ts](../src/lib/access.ts)).

**Who is who.** "Listing office" is the one office named on the listing, not the
whole brokerage. "MLS staff" is an active account that holds the staff role. A
suspended (inactive) account can do nothing, whatever its role. Anything the tables
below do not allow is refused.

**Documents.** Each document has one permission. A new document starts at the most
restrictive.

| Permission | Who can view and download |
| --- | --- |
| Listing agent, their assistant, and brokerage positions (the default) | The listing agent and their assistant; the responsible broker, managers and administrators whose position reaches the listing; and MLS staff |
| Listing office, the agent's assistant, and brokerage positions | The same, and agents in the listing office |
| All MLS members | Any active member: agents, brokerage staff and MLS staff |

- The listing agent can add, rename, replace, and delete documents and change their
  permission, until the listing is Closed, Canceled, or Expired. MLS staff can at
  any time, as a correction with a reason.
- PDF, JPEG, and PNG only, identified by the file's content, up to 15 MB each and
  25 per listing. The limits are in
  [src/lib/rules/local.ts](../src/lib/rules/local.ts).
- Files are kept in a folder nothing serves directly, under generated names. The
  only way to one is a download route that checks access on every request and
  always sends the file as a download.
- A document someone may not see is left out of what they are sent, and asking for
  it directly gets the same "not found" as a document that does not exist.
- Replacing or deleting a document takes it out of the application at once: no one
  is served it again. Its file is deleted from disk later, by the next backup run,
  and stays inside backups until they are pruned (see "backup and recovery"), so
  deleting a document does not make it unrecoverable at once. History keeps its
  name, type, size, and SHA-256 hash, but not its contents.

**Showing instructions.** Instructions, requirements, a contact, and lockbox type
and location.

| Listing status | Who can view |
| --- | --- |
| Coming Soon, Active, Active Under Contract, Pending, Hold, Withdrawn | Any active member |
| Closed, Canceled, Expired, and any other status | The listing agent, agents in the listing office, and MLS staff |

Showing details never appear in search results.

**Limits you should know about**

- **Files are not scanned for malware.** Checking that a file is a PDF or an image
  says what type it is. It does not show the file is safe to open, PDFs included.
- **Entry codes are a usage restriction, not a guarantee.** OSMLS has no field for
  lockbox combinations or gate codes, and the forms tell agents not to enter them.
  Nothing stops someone typing a code into free text or uploading a file that
  contains one.
- No earlier versions of a replaced document are kept.
- There is no record of who viewed or downloaded a document.
- Files are stored on local disk only.
- Change history, which describes documents by name, is visible to MLS staff only.
- Members cannot export documents. Any way of doing so that is added later must use the
  same access rules. Whoever runs the installation can take every document, whatever its
  permission, in a backup or a
  [full export](data-exchange.md#taking-everything-out-the-full-export).

## Market research

Sold search, days on market, and comparables.

**Days on market are a policy, not a fact.** The RESO Data Dictionary defines both
days on market (DOM) and cumulative days on market (CDOM) only as "defined by the
MLS business rules", so figures from different MLSs are not comparable. OSMLS does
not pick one policy for everyone. It has six settings, which an MLS changes on the
**Settings** screen (see [staff permissions and market-time settings](administration.md#staff-permissions-and-market-time-settings)). A new
installation starts with the values in
[src/lib/rules/market-time.ts](../src/lib/rules/market-time.ts):

| Setting | What it decides | Starting value |
| --- | --- | --- |
| Statuses that accumulate days | The one list of statuses in which a listing gains days. In every other status the count is paused. | Active, Active Under Contract |
| Relisting gap | How long a property may be off the market and still have a new listing continue the old count. | 30 days |
| Brokerage change resets the count | Whether a relisting by a different brokerage starts from zero. Brokerages are compared, not offices. | No |
| Address fallback | Whether listings may be matched by address when a parcel match is not possible. | On |
| Gap endpoint | Whether the gap ends when the new listing was entered, or when it first went on the market. | Entered |
| MLS time zone | The time zone whose calendar dates are counted. | Pacific time |

- **These are OSMLS's starting values, not a standard.** An MLS adopting OSMLS
  should set them to match its own rules.
- **Changing a setting recalculates the past.** Nothing is stored: the figures are
  worked out from each listing's status history whenever they are shown, so a new
  value changes them for old listings too. A policy cannot be applied from a date.

How the count works with the defaults:

- Days are calendar dates in the MLS time zone. A stretch on the market counts the
  difference between the date it started and the date it ended; time spent Pending,
  on Hold, or Withdrawn in between is not counted.
- CDOM adds the DOM of the earlier listings a listing continues. The most recently
  entered earlier listing of the same property is found first, and only then
  tested: it must have ended Canceled, Expired, or Withdrawn, and the new listing
  must have been entered fewer than 30 days after it ended. If it fails, the chain
  stops there. **A sale always breaks the chain.**
- The 30 days run from the date the earlier listing reached its final status. For a
  listing that went Pending and was canceled weeks later, that is the cancellation,
  not the day it stopped accumulating days.
- If a new listing is entered before the earlier one has ended, it continues the
  earlier one, and the days when both were on the market are counted in both, so
  they appear twice in CDOM. Nothing is subtracted. This is a deliberate default.
  An earlier listing that is still open is never continued.
- Two listings are the same property if their parcel number, county, and state all
  match, or, when either lacks a parcel number or county, if their street number,
  street name, city, state, and ZIP code match exactly. Unit numbers must agree
  either way. A parcel number alone never matches, because it is only unique
  within the county that issued it.

**Sold search.** Search by closing date and closing price, and sort by price, close
date, or days on market. Results show DOM and CDOM.

**Timeline.** Each listing shows members its status and price changes with their
dates. It names no one and says nothing about staff corrections, documents, or
showing instructions; full change history remains for MLS staff.

**Comparables.** From a listing, "Find comparables" lists other listings that are,
by default, closed within 180 days, of the same property type, within 1 mile,
within 20% of its living area, and within 1 bedroom (not for land). Each criterion can be
changed.
A listing with no map location is compared within its ZIP code instead. The page
shows the median close price, price per square foot, and days on market when there
are at least three sales. **These describe those sales. They are not a valuation,**
and no adjustments are made between properties.

**Limits you should know about**

- Matching by address is fragile: "12 Oak St" and "12 Oak Street" do not match.
- Matching depends on what was typed. A wrong parcel number, county, or unit can
  link unrelated listings or miss a real relisting. Compliance staff can say
  which earlier listing a listing continues, or that it continues none (see [compliance flags and relisting links](administration.md#compliance-flags-and-relisting-links)).
- Overlapping listings of one property count their shared days twice, as described
  above. Two open listings of one property should be rare; an MLS that has them
  will want its own rule, and there is no setting for it.
- Sorting by days on market works on the listing's own DOM, not CDOM.
- Comparables use distance in a straight line between map pins. A comparable with
  no pin, found by ZIP code, shows no distance and is listed after those that have
  one.

## Saved searches and collections

Printable reports, saved-search activity, and sharing with scheduled email alerts build on these and are described below.

- **Saved searches.** Save the current search under a name, run it again, rename
  it, update its criteria, or delete it. A saved search keeps the criteria, not the
  results. One for sales in the last 90 days always means the 90 days up to the day you
  run it; dates you typed stay as typed.
- **Collections.** Named lists of listings. Add listings from search results or
  from a listing's page; open a collection to see them as they are today.

**Saved work does not grant access.** It is a member's private note of what to look
at, never a way to see something.

- It belongs to the member who created it. No one else can see or change it: not a
  colleague in the same office, and not MLS staff.
- Ownership is checked on the server for every read and every change. Asking for
  someone else's saved search or collection gets the same "not found" as asking
  for one that does not exist.
- Running a saved search performs an ordinary search as the member is now, and
  opening a collection reads each listing as the member may see it now. Showing
  details and documents never appear in either.
- "Only my listings" is saved as that choice, not as a member, so a saved search
  cannot be used to search as someone else.
- Nothing restricted is stored: a saved search holds criteria, and a collection
  holds which listings are in it.
- A suspended account can use none of its saved work. It is kept, and is there
  unchanged if the account is reinstated.

If the application no longer accepts something a search was saved with, that
criterion is ignored when the search is run and the page says which ones were, since
dropping a criterion usually widens the results.

Limits, set in [src/lib/rules/local.ts](../src/lib/rules/local.ts): 50 saved searches
and 50 collections per member, 200 listings per collection, and names of up to 80
characters that are unique for that member.

Not included: sharing saved work with anyone, folders, notes, reordering, and MLS
staff access to members' saved work.

## Printable reports

A member can print
one listing, a collection, or the current search results, as an **agent copy** or a
**client copy**. Printing is the browser's own, including "Save as PDF"; OSMLS does
not generate or store PDFs.

- **Client copy.** The first thing OSMLS produces that is meant to leave the MLS.
  It is built on the server from one explicit list of permitted fields, in
  [src/lib/rules/client-copy.ts](../src/lib/rules/client-copy.ts): listing number,
  status, type, list price, close price and date when closed, address, beds, baths,
  living area, lot size, year built, public remarks, photos, the listing agent's
  and office's names, and the details of the member who prepared it. Nothing else
  is sent to the browser. Photos are referred to by the application's photo
  address only.
- **Agent copy.** Adds days on market, original list price, county, parcel number,
  and showing details where the requesting member may see them under
  [src/lib/access.ts](../src/lib/access.ts). Every page is marked as an agent copy.
- **No printout** carries change history or documents, for any member.
- A client copy includes only Active, Active Under Contract, Pending, and Closed
  listings. This, and leaving days on market and original list price off client
  copies, are OSMLS's starting defaults, set in that same file. They are not access
  rules and not a statement of any MLS's policy.
- A report holds up to 50 listings, and a single listing up to 6 photos (set in
  [src/lib/rules/local.ts](../src/lib/rules/local.ts)). Status is applied before the
  limit. A report says, at the top and the bottom, what it left out and why. A report
  of a search is made from its first 100 matches. If there were more, it says it is
  incomplete and gives no total; the search page has the total.
- Collections print in the order listings were added; searches in the search's
  chosen order. A report of someone else's collection is "not found".

Not included: generated PDFs, comparables or CMA reports, logos or branding,
choosing which fields to print, a map in print, a record of what was printed, email,
and share links. The page footers that repeat "agent copy" on every printed page
rely on CSS page-margin boxes, which Chromium-based browsers support; other
browsers still print the label at the top of the report.

## Saved-search activity

Each saved search
shows what is new or changed since its activity was last reset: on the saved
searches list as a count, and on a page of its own. Scheduled email alerts are described below; they never mark this activity as seen.

- **What counts.** A new listing, a status change, and a list price change. Nothing
  else: not remarks, photos, documents, showing details, address, beds, or baths.
- **What a member is given.** The change and when it happened. Activity is built
  from the change history, which only MLS staff may read in full, so who made a
  change, whether staff made it, and the reason given are never sent.
- **Which listings.** Those that match the search as the member would run it now
  and have such a change. A second group, "may no longer match", holds listings
  that do not match now and would with their status and list price as they were.
- **A limit of that second group.** Only status and list price are taken from
  history. Every other criterion is checked against the listing as it is today. A
  listing whose bedrooms, address, or map location also changed can appear there
  without ever having matched, or be missing although it did; and a listing that
  started or stopped matching only because another field changed is not reported.
- **"Since".** Saving a search starts it with no activity. Changing its criteria
  starts it again. Renaming does not. Saved searches made before this feature
  start from when it was installed.
- **Seen only when you say so.** Only the button on the activity page marks
  activity as seen. Viewing, reloading, counting, and running the search change
  nothing. The button clears everything up to when its page was loaded, and
  nothing that arrived after. When the page left anything out, the button says so.
- **Limits**, set in [src/lib/rules/local.ts](../src/lib/rules/local.ts): 100 listings
  a page, most recently changed first, and each listing's 10 most recent changes.
  The page says when more listings have activity, without claiming a count, and how
  many earlier changes each listing leaves out.
- Activity belongs to the saved search's owner. Anyone else gets "not found", for
  reading it and for marking it seen.

How the checkpoint works, and what it costs: a saved search remembers a history
sequence number. A database trigger hands those numbers out in the order
transactions commit, by making each transaction that records a listing change take
one lock until it ends. That is what makes "everything up to number N" safe: a
change committed late cannot land behind a checkpoint and be skipped. The cost is
that changes to listings are committed one at a time across the whole MLS. Photo
and document files are written before that lock is taken. What this costs has been
measured on one machine: see [performance measurement](operations.md#performance-measurement).

Not included: activity for collections, a count in the
page header, live updates, dismissing single changes, and rebuilding criteria other
than status and list price from history.

## Sharing with clients and scheduled email alerts

A member can give a
client a link to one listing or to one of their collections, and can have activity
on a saved search emailed to themself on a schedule.

**Links for clients**

- **No account needed.** The link is the permission: anyone holding it can open the
  page until it expires or is revoked. Treat a link like the listing sheet it
  replaces.
- **Client copy only.** The page is built by the same function, from the same list
  of permitted fields and statuses, as a printed client copy
  ([src/lib/rules/client-copy.ts](../src/lib/rules/client-copy.ts)). Tests read the
  whole response, for a listing and for a collection, and find nothing else in it.
- **Current contents.** A page shows listings as they are when it is opened. A
  collection link shows what is in the collection then, so **a listing added later
  becomes visible to anyone holding the link**; the collection page says so and
  says when a collection is shared. A listing outside the client statuses is left
  off and counted, and a page is cut off at 50 listings and says so. A listing its
  seller has kept from public display is left off without being counted, and one
  whose address is withheld is shown without it: see
  [who sees a listing](#who-sees-a-listing).
- **Expiry.** 7, 30 (the default) or 90 days. There are no permanent links and no
  extensions.
- **Shown once.** Only a hash of a link is stored, so a link is shown when it is
  made (and in the email, if emailed) and cannot be read back afterwards.
- **Ending access.** A link stops working when its owner revokes it, when it
  expires, while its owner's account is suspended, and when a shared collection is
  deleted. Each answers exactly like a link that never existed, for the page and
  for its photos.
- **Photos.** Served under the link's own address, only while the link works and
  only the photos its page shows. The members-only photo address is unchanged.
- **Not stored or passed on.** Pages and photos are sent with `no-store`, are
  marked not to be indexed, send no referrer, and load nothing from other sites.
  Who opens a link is not recorded.
- **Limits.** 50 working links and 50 emailed links a day per member.
- **What revoking cannot do.** It cannot recall a page or a photo someone already
  saved.

**Email**

- **The operator's mail server.** Set `SMTP_URL` and `MAIL_FROM`. With either
  unset, email is off: the screens say so, links can still be made and copied, and
  alerts cannot be switched on.
- **The demo delivers nothing.** It (`docker-compose.demo.yml`) starts a
  [Mailpit](https://mailpit.axllent.org/) mail catcher; read what was "sent" at
  http://localhost:8025.
- **Plain text, and no listing data.** A sharing email has the member's name and
  office, an optional short note, the link, when it expires, and a link to stop
  further email. Replies go to the member.
- **Not handled:** bounces, delivery reports, and sender reputation (SPF, DKIM).

**A recipient's address**

- **Kept only while its link works.** It is deleted when the link is revoked, and
  by the scheduled command once the link has expired.
- **Stop link.** Every sharing email has one, and it needs no account. Opening it
  changes nothing; its button deletes the address from every link and blocks
  further email to it from this installation. Links already sent keep working.
- **How the block is kept.** As a keyed hash of the address, not the address. A
  member who enters a blocked address is told it cannot be emailed.
- **Records.** A link's record, with the keyed hash of its recipient, is deleted 30
  days after the link ended. After that its stop link no longer works. Deleting a
  shared collection ends its links and deletes their addresses but keeps these
  records for that time, so the emails still count towards the daily limit and
  their stop links still work.

**Scheduled alerts**

- **To the member only.** A saved search's owner can have its activity emailed to
  their account address, daily or weekly. It is off until switched on. Nothing is
  emailed to clients on a schedule. A suspended member is sent nothing; that is
  checked again for each alert as it is sent, not once for the run.
- **What the email says.** How many listings have activity, and a link to the
  activity page, which requires sign-in. No listing data.
- **Run by a command.** `pnpm alerts:send` sends what is due and deletes expired
  addresses and old link records. The operator schedules it; the Compose demo runs
  it hourly. Only one run proceeds at a time.
- **A separate checkpoint.** Email has its own checkpoint. Sending never marks
  activity as seen in the application, and marking as seen never holds back an
  email.
- **Nothing is skipped.** The email checkpoint moves only after the mail server
  accepts the message, to a boundary read in the same snapshot as the activity.
- **Not exactly once.** Email cannot promise that. What happens instead:

  | Outcome | What happens |
  | --- | --- |
  | The server refuses, or cannot be reached | Not delivered. Tried again on the next run. After 5 in a row the alert pauses. |
  | No answer after the message was handed over, or the server accepted and recording that failed | It may or may not have been delivered. Tried again on the next run, up to 3 sends in all, then the alert pauses. |

  A paused alert says so on the saved searches page, and after unknown outcomes
  says the email may have arrived up to 3 times or not at all. Pausing skips
  nothing: resuming sends what is pending. Repeats carry the same Message-ID, which
  some mail systems use to hide duplicates; that is not relied on.
- **When the checkpoint starts again.** Switching alerts on, or on again after
  being off, starts from that moment. Changing the criteria resets it, with the
  schedule and any pause. Renaming and changing the frequency keep it, and so does
  a suspension: once reinstated, the member is sent what accumulated.
- **Changes during a send.** A send that finishes after the member changed the
  criteria or switched the alert off does not write over what they set.

Not included: client accounts, scheduled email to clients, sharing a saved search,
HTML or branded email, open and click tracking, bounce handling, staff screens for
members' links, and text messages. How an unknown outcome is recognised depends on
the mail library's error codes; anything not recognised as a refusal is treated as
unknown.

## Your account

Your name at the top of every page opens your account.

- **Change your password.** Type the one you have and a new one of at least 15
  characters; a few words together are easier to remember than something short and
  complicated. One that is commonly used or has appeared in a data breach is
  refused, and so is your own name or email address. Changing it signs you out
  everywhere else.
- **A password from before the rules changed** still signs you in, and takes you
  straight to this page to choose another before anything else opens.
- **Recent sign-ins.** Each sign-in and each refused try, with when, from what
  network address and in what browser. If one was not you, change your password
  and tell MLS staff.
- **Face or fingerprint sign-in.** Sign in with your face, your fingerprint or
  your device's PIN, and type nothing. It is the easiest way to protect your
  account, and it cannot be typed into a fake site.
  - **Turning it on:** on the sign-in page, tick **Use my face or fingerprint to
    sign in next time** and sign in as usual. Your phone or computer asks once,
    and you carry on. If you say no, or it does not answer, you are signed in all
    the same and can tick the box another time.
  - **Afterwards** the box stays ticked on that device. Press **Sign in** with
    nothing typed and your device asks for your face or fingerprint. Your password
    still works too.
  - **Turning it off on one device:** untick the box there. To remove it
    altogether, use **Remove** on this page; it asks for your password.
  - **Only on a phone or computer that is yours alone.** Anyone who can unlock the
    device can sign in as you.
  - **Your other devices.** A passkey is usually kept in your Apple, Google or
    Microsoft account, so your other devices on that account may already have it.
    If one does not, sign in there with your password and tick the box.
  - **A device that cannot do it** does not show the box.
  - **Lost or sold a device?** Remove it here, or ask MLS staff to remove it.
- **Two-step sign-in with an authenticator app.** The other way to protect your
  account. With it on, signing in takes your password and then a six-digit code
  from an authenticator app on your phone, so someone who learns your password
  still cannot get in. Your MLS may require a second step: face or fingerprint
  sign-in counts as one, and you are offered it first.
  - **Turning it on:** choose **Set up two-step sign-in**, give your password, scan
    the code on the screen with the app (or type the key shown under it), save the
    ten recovery codes somewhere away from your phone, and enter the code the app
    shows. The scan code, the key and the recovery codes are shown only once.
  - **On an iPhone** you need no app. Point the Camera at the code on the screen.
    Passwords opens and says "Choose a password to add this verification code".
    Choose the password you saved for your MLS. If it is not in the list, tap **+**
    to add it. Your iPhone then shows the code under that password, and Safari can
    fill it in for you when you sign in.
  - **This takes a few minutes and some care the first time.** If your MLS does not
    require it, it is your choice.
  - **Trust this device.** On a computer or phone that is yours alone, tick this
    when you enter a code. That device then signs in with your password alone.
    Thirty days after you last entered a code, on any of your devices, it asks for
    one once, and carries on. Entering a code on one device renews all the devices
    you have trusted. **Forget every trusted device**, on this page, makes each of
    them ask again: do it if one is lost.
  - **Lost your phone?** Sign in with your password, choose to use a recovery code,
    and enter one. Each works once. Then set up a new authenticator.
  - **A new phone:** choose **Set up a new authenticator**. It asks for your
    password and a current code or a recovery code. The old authenticator, its
    recovery codes and your trusted devices stop working the moment you begin, so
    finish it in one sitting: left half done, you will need MLS staff to reset it.
  - **Lost your phone and your recovery codes?** Ask MLS staff to reset your second
    step. They will confirm who you are, and you will be emailed a link. With that
    link and your password you set up a new authenticator.
  - **Turning it off** takes your password and a current code, and is not offered
    where your MLS requires it.
