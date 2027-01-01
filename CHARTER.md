# OSMLS Charter

OSMLS: an open-source MLS platform created by Daniel P. Harris.

This file records what the project is for, what has been decided, what each release
covers, and what has and has not been done. "Maintainer" means Daniel P. Harris.

## Status

**OSMLS is an early release that runs on synthetic data. It is not
production-ready.** No real MLS uses it, it has had no security review, and it is not
RESO certified.

Roadmap items 1 to 11 (section 10) are delivered. Item 12 is implemented, tested
and running on the hosted demonstration, and two of its proofs are still to be done: a
month-long rehearsal with five readers, and a walk through its scenarios by hand. Item 13,
account security, is implemented, tested and on the hosted demonstration.
Its passwords and two-step sign-in were walked through by hand, and its staff screens
by automated tests only. Sign-in with a passkey (13B) was added to it and tried by hand
on a Mac and an iPhone. Item 14, fair-housing reminders, is implemented, tested and on
the hosted demonstration; it is advice to the person writing, not a compliance check.
An optional AI reading of remarks (14B) was added to it and is turned on at the hosted
demonstration; the built-in rules remain what a new installation uses. Item 15, leaving
and handing over, is implemented and tested, and is not on the hosted demonstration. An
MLS can take out everything it put in, as files other software can read, and a guide says
how to change who runs an installation. Those who wrote that guide have followed it
between two installations on one computer. Nobody else has yet.
What follows is a
record in the order things were built, and each entry was true when it was written. The
first five are about version 0.1 as it was released on 2026-11-18. Since then OSMLS has
gained a Web API endpoint and runs of RESO's certification tool, phone layouts for the
search page and the menu, and checks by hand in Safari on a Mac and an iPhone.

- Implemented: every item in the version 0.1 scope (section 5).
- Tested: 26 automated tests of rules, validation, and database behaviour, and one
  browser test of the whole workflow, pass against both the development server and
  the Docker Compose build.
- Installation: a fresh clone followed the README with an uncached Docker build on
  the machine it was developed on (macOS). The Docker demo started and seeded, and
  the developer setup passed lint, type-check, all tests, and the browser test.
  This does not establish that it works in other environments.
- Release review: no credentials or personal data in the repository; all demo data
  is synthetic; dependencies are under permissive licenses (one LGPL image library
  is pulled in by Next.js and is not redistributed here); two known advisories
  affect development tools only, not the running application.
- Not tested at that release: other machines or operating systems, browsers other than Chromium,
  phone-sized screens, and RESO's certification tests (there is no Web API endpoint
  to test).
- Map search (roadmap item 1) is implemented on top of 0.1: pinning a listing,
  results on a map, and searching the visible map area. Tested by 45 automated
  tests and 3 browser tests, which use a blank local map style. The default map
  service was checked by hand in a production build at desktop and phone widths,
  in Chromium only.
- Documents and showing instructions (roadmap item 1 after map search) are
  implemented, with access rules for each. Tested by unit tests of every
  combination of viewer and permission or status, database tests, and a browser
  test that checks what each kind of viewer is actually sent, including by direct
  request. Uploaded files are not scanned for malware, and keeping entry codes out
  of the system is a usage restriction, not a guarantee.
- Market research is implemented: sold search, days on market and cumulative days
  on market, a member timeline, and comparables. The market-time rules are six
  settings, not a standard; staff who hold "Manage settings" change them on a
  screen, and a change recalculates past figures. Every worked example from the design is a test, each
  setting has a test showing it changes the result, and a browser test covers the
  screens against seeded data. Comparables are not a valuation.
- Saved work, sharing, and alerts is implemented: all four slices are
  delivered. Saved searches and collections (slice 1) are private to their
  creator and grant no access; ownership is tested for every operation and every
  kind of viewer, and overlapping requests are tested. Printable reports (slice 2)
  come as an agent copy and a client copy. A client copy is built from one explicit
  list of permitted fields, and tests read the whole response to confirm nothing
  else is sent. Print layout was checked in Chromium only. Saved-search activity
  (slice 3) shows new listings, status changes and list price changes since a
  checkpoint the member moves only by marking activity as seen. A test commits a
  change late and confirms it is not skipped. To make that safe, changes to
  listings are committed one at a time. What that costs was measured on one
  laptop (docs/operations.md, "Performance measurement"); that is not a capacity figure
  for any installation. Sharing and scheduled alerts (slice 4) give a client a link to
  a listing or a collection, built from the same client-copy list, and email a
  member the activity on their saved searches. Tests send real email to a mail
  catcher, read the whole shared response, and cover every way a link's access
  ends. Email cannot be delivered exactly once: an alert whose outcome is not
  known is retried up to three sends, then pauses and says so. Bounces are not
  handled.
- Administration is implemented: all three slices are delivered. MLS staff can
  add members, change their details, role and sign-in email, send password
  links, and suspend or reinstate access with a reason, all recorded. They can
  add offices, group them into brokerages, deactivate and reactivate them, and
  move agents between them; an active agent is always in an active office, and
  an active branch always has an active main office. Tests cover every kind of
  viewer and the overlapping actions that could break those rules.
  Administration is divided into four capabilities held by individual staff
  accounts (manage members, offices, settings, staff), read again inside each
  protected operation; managing members does not allow acting on staff
  accounts, and someone can always manage staff. The six market-time settings
  are kept as versions in the database and changed on a screen with a reason;
  each page, action and alert run uses one version throughout. There are no
  custom roles, no staff limited to particular offices, and no settings that
  apply from a date.
- Compliance flags are implemented. Any active member can flag a problem with a
  listing; staff who hold a fifth capability, "Manage compliance", see a queue
  and close each flag with a note. A flag changes nothing about its listing.
  Who raised a flag is given to compliance staff only; the listing agent and
  their office see the flag, its description and its closing note, which are
  free text and are not redacted. Compliance staff can also say which earlier
  listing a listing continues, or that it continues none; a named listing
  settles only that it is the same property, the market-time settings still
  apply, and a link is never followed past a sale. Tests cover every kind of
  viewer, both limits under simultaneous submissions, and the overlaps that
  could get past a suspension or a revoked capability. Nothing finds problems
  automatically, and this is not legal compliance. A gap of the same kind in
  the sharing work, where a member suspended while a request was waiting could
  still be given a client link, was closed on 2026-11-20 (issue #29).
- Data exchange is implemented: all three slices are delivered. An outside system
  holding a bearer token reads listings, agents, offices and photo records
  through a read-only RESO Web API. What it carries is one hand-written
  allowlist: every status, and never documents, showing instructions, lock box
  details, members' contact details, or MLS staff accounts. Staff who hold a
  sixth capability, "Manage data access", add and revoke the systems that may
  read. RESO's certification tool passes against a local instance; that is not
  a certification, its variations check and HTTPS were not tested, and the data
  was small and synthetic. Complete synchronization is not promised. There are
  two feeds, each a narrowing of the allowlist: the full one, and a public
  display feed with the client-copy statuses and fields, in which a sale price
  is given only for a sale. A data consumer reads one feed, fixed when it is
  added. Members export the up-to-100 listings a search reads as a CSV file, in
  an agent kind and a client kind with fixed columns and no showing or lock box
  details; each download is recorded, and a cut-off search is disclosed without
  a total. Staff who hold a seventh capability, "Import listings", load new
  listings from a CSV file on behalf of agents: each is checked and created by
  the one path a hand-entered listing takes, nothing is created until a preview
  is confirmed, and a commit creates exactly the rows the preview accepted or
  nothing. The importer cannot migrate an existing MLS's historical records;
  that is deferred (section 4).
- Production operations is complete: all three slices are delivered, and with
  it the agreed roadmap (section 10). That is not production readiness. One command
  backs up the database and the photo and document files together, as one
  state the system was in, with the application in use throughout; another
  restores them into an empty database and folder and checks the result. A
  drill in the test suite destroys a database and its files and restores them.
  To make that possible, removing a photo or a document no longer deletes its
  file at once: it leaves the application immediately, and its file is deleted
  later, once the media folder has been given to that database alone, and remains in backups until they are pruned. This is proved locally
  only, and backups stay on the same machine, unencrypted. The installation
  also watches itself: two health checks, a record of every backup and
  scheduled run, an email to one operations address when a backup is overdue
  or failed, a scheduled task does not finish, alerts are not being sent, or
  files cannot be stored, and a status screen for staff. It cannot report that
  the machine is off, that the database is unreachable, or that its own
  scheduled command has stopped; a monitor outside it is needed for those and
  is not built. What committing listing changes one at a time costs was
  measured, on one laptop with a synthetic dataset: the figures and their
  limits are in docs/operations.md, and nothing was changed because of them.
- Listing field definitions (roadmap item 6) are implemented and tested. Descriptive
  fields are described as data, and one was added to a running installation by its
  description alone. Homes can record stories, garage spaces, bathrooms by type and
  association fees, and land is no longer asked for bedrooms and bathrooms. These
  fields are for signed-in members only, and there is no screen for managing them.
- Search usability (roadmap item 7) is implemented and tested. One box and a list of
  filters replace the old form, so any searchable field an installation adds is offered
  without programming. Every match is counted, listed and, where it has a location,
  on the map. Listings that left one question blank are shown apart from matches.
  Reports and exports still read only a search's first 100 matches.
- Deployed: as a demonstration only. Since 2026-11-29 the maintainer runs a
  hosted demonstration on Railway with synthetic listings and photos. It has
  been checked for authenticated feed access and for keeping its data across a
  restart. It was brought up to roadmap item 11 on 2026-12-20, to item 12
  on 2026-12-22, to item 13 on 2026-12-26, to 13B on 2026-12-27 and to item 14 on
  2026-12-29. It has not been
  validated for production MLS use, has no backups
  arranged, and no real MLS uses it.
- Who sees a listing (roadmap item 12) is implemented and tested. A seller's choice of
  who sees the listing, and whether its address is shown publicly, is set on the listing
  and honoured by searches, counts, reports, exports, client links, saved work, photos,
  documents and both feeds. A feed's reader can follow a log of changes, fetching each
  changed record by its key, to keep its own copy true. One reader written for the
  purpose did so over HTTPS on one machine with synthetic listings. On the hosted
  demonstration, a separate reader that supplies a demonstration broker's website
  followed an address being withheld, one listing being withdrawn, two being withdrawn
  at once, and their return (2026-12-24). A month-long rehearsal with five readers has
  not been done, and the scenarios were walked through by a script driving the real
  screens, not yet by a person. This is not a certification, and
  RESO's own tool was not run on the log.
- Account security (roadmap item 13) is implemented and tested. A password must be at
  least 15 characters and not a commonly used or breached one, checked inside the
  installation. A member changes their
  own, and may add a second step at sign-in: a code from an authenticator app, with
  recovery codes, and a device of their own trusted for 30 days at a time. An MLS
  chooses who must have a second step. Staff see each account's sign-ins, lock down an
  account believed stolen, and reset a second step its owner has lost. It has been
  tested by automated tests through the real screens, and a code drawn for an
  authenticator was read back by one independent reader. The maintainer walked through
  passwords and two-step sign-in by hand in Safari on 2026-12-25 and scanned a code with
  an iPhone; lock-down, the staff reset and the MLS's rule were tried by automated tests
  only. Setting up an authenticator worked, and was judged more than most agents should
  be asked to do. It has been on the hosted demonstration since 2026-12-26. It has had no
  independent security review.
- Sign-in with a passkey (roadmap item 13B, an addition to item 13) is implemented and
  tested. A member can sign in with their face, their fingerprint or their device's
  PIN, turned on with one tick box on the sign-in page; the password still works. OSMLS
  accepts a passkey only when the device has checked the person, and then counts it as
  a second step where the MLS requires one. It has been tested by automated tests with
  a software device, and tried by hand in Safari on a Mac and with Face ID on an iPhone,
  the iPhone on the hosted demonstration (2026-12-27). It has not been tried on Windows
  or Android, with a security key that plugs in, or by agents working unaided. Account
  security has been on the hosted demonstration since 2026-12-26 and passkeys since
  2026-12-27. Neither has had an independent security review.
- Fair-housing reminders (roadmap item 14) are implemented and tested, and have been on
  the hosted demonstration since 2026-12-29. While public remarks are written, OSMLS
  reads them for common wording about who should live in a home, and shows the writer
  a reminder that quotes their own words. It is advice: nothing is blocked, recorded or
  reported, and an MLS can turn it off. A member can flag a listing as a fair-housing
  concern. It is not a compliance check. It knows eleven kinds of plain statement and
  does not understand meaning, so a listing that draws no reminder has not been
  cleared. On 300 remarks written to test it, it flagged none of 210 legitimate ones,
  31 of 60 plainly stated concerns and none of 30 worded indirectly. Run once,
  unchanged, on about 11,800 real residential sales descriptions from one market, it
  gave a reminder on 82, about 1 in 144; 43 were judged useful and 39 unnecessary. The
  82 were read in two reviews made with AI assistance, and the maintainer decided the
  kinds of wording on which the two disagreed. No working agent has yet said whether
  the reminders help. Its scenarios were walked through in a real browser on the
  maintainer's behalf, not by the maintainer himself.
- Optional AI reading of remarks (roadmap item 14B, an addition to item 14) is
  implemented and tested. An MLS with an account of its own at one of two AI providers
  can have that provider read remarks in place of the eleven built-in rules. It catches
  more, and the built-in rules answer whenever it cannot. OSMLS works fully without it,
  ships no key and has it off as installed. It is still advice and still not a
  compliance check. It has been on the hosted demonstration since 2026-12-31, turned
  on there with one provider and a limit of 1,000 checks a month. Its scenarios were
  run in a real browser by a script, with a real provider and invented remarks only,
  on the maintainer's behalf and not by the maintainer himself. No working agent has
  said whether its reminders help.
- Leaving, and handing over (roadmap item 15), is implemented and tested. One command
  writes everything an MLS put in as CSV files, with its photos and documents and a
  description of all of it, so that it can be read without OSMLS; another checks such an
  export with no database. What opens the installation and nothing else is left out:
  passwords, second-step secrets, sign-in keys and open sessions. A guide says what an
  MLS should hold itself, how to hand an installation over with or without the outgoing
  operator's help, and what cannot be undone afterwards. The export was loaded back and
  compared with its source in the tests, read by two other programs by hand, and run
  at 30,000 invented listings. The guide was followed once, between two
  installations on one computer, by those who wrote it. **No one outside the project has
  followed the guide or read an export,** none of it has been tried on a Linux server or
  at a real web address, and it is not on the hosted demonstration.

## 1. Purpose

Guiding principle, mission and purpose added 2026-12-15. They say what OSMLS is for and
where it is meant to go. [Status](#status) says what exists today.

### 1.1 Guiding principle

> An MLS should be able to replace its technology provider without having to replace its technology.

### 1.2 Mission

OSMLS exists to give MLS organizations the ability to own, operate and control the
technology that manages their most valuable asset — their data.

Through open-source software, open standards and independent deployment, OSMLS aims to
enable organizations to establish their own operating rules, choose their technology
partners and determine how their information is collected, managed and distributed.

Its long-term objective is to provide a modern, reliable and superior alternative to
proprietary MLS platforms while preserving the independence of every organization that
uses it.

### 1.3 Why this project exists

- Give MLS organizations greater independence from proprietary technology vendors.
- Return control of MLS technology and data management to the organizations
  responsible for them.
- Reduce financial and technical barriers to establishing and operating an MLS.
- Provide a transparent, openly licensed platform that organizations and developers can
  inspect, operate, modify and improve.
- Encourage collaboration and shared development throughout the real estate industry.
- Support association-owned, independent and broker-owned MLS organizations equally.
- Make adopting, operating and leaving OSMLS as straightforward as possible.

The project's original commitments still apply:

- Provide a focused, openly licensed core MLS that organizations and developers can
  inspect, run, adapt, and learn from.
- Show in working code how the essentials of an MLS fit together: listing data,
  rules, permissions, and accountability.
- Be a place for people in MLS and real estate technology to collaborate.
- Not built primarily for profit. Adoption by an MLS is welcome but is not something
  the project depends on.
- The code is free to use under an open-source license. Hosting, implementation,
  maintenance, and support remain the cost of whoever runs it.
- The project should be worthwhile even with a single contributor.

## 2. Product direction

- A focused core MLS covering what people need for everyday work.
- The first iteration did not pursue feature parity with Matrix or Flexmls. That was a
  boundary for the first version, not a limit on what OSMLS may become. Established
  platforms show what an MLS needs to accomplish; their feature lists are not OSMLS's
  roadmap.
- Working, integrated workflows over a broad set of unfinished features.
- Local fields and operating rules configurable where practical.
- Responsive web application. No native mobile apps initially.

### 2.1 Development philosophy

Added 2026-12-15.

> Keep the core small, the interfaces open, and the possibilities extensive. Build only
> what has earned its place, while preserving the ability to grow without unnecessary
> complexity.

1. **Core functionality first.** Prioritize the essential daily work of an MLS.
2. **Reliability before novelty.** Protect security, stability, data integrity and
   interoperability.
3. **Build with the advantage of hindsight.** Learn from existing platforms, question
   inherited assumptions and pursue better solutions using modern technology and
   methods.
4. **Keep it lean.** Every feature must justify its complexity and ongoing maintenance
   cost.
5. **Design for independence.** Avoid unnecessary dependencies on individual vendors,
   services and infrastructure providers.
6. **Embrace open standards.** Make information accessible, portable and interoperable
   through appropriate, documented interfaces and permissions.
7. **Enable an ecosystem.** Consider whether external applications can deliver a
   capability before incorporating it into the core.
8. **Design for the future without overbuilding.** Address foundational decisions early
   when reversing them later would be expensive. Before building something, check the
   proposals for a better answer already worked out. Build the simplest thing that
   works now and does not have to be torn out to get there, and settle any conflict
   before starting.
9. **Preserve ideas without creating obligations.** Maintain a catalog of worthwhile
   possibilities while keeping the active roadmap focused. The catalog is
   [docs/proposals](docs/proposals/README.md); the roadmap is [section 10](#10-roadmap).
10. **Demonstrate before claiming.** Measure results, test assumptions and communicate
    capabilities and limitations honestly.

## 3. Core categories

The exact feature list per release is not final, and "most-used features" has not
been validated against usage data.

| Area | Capabilities |
| --- | --- |
| Listing management | Enter and edit listings; photos and documents; price and status updates through closing. |
| Property search | Field-based and map-based search: address, listing number, location, price, characteristics, status. |
| Listing review | Photos, details, agent information, showing instructions, documents, with access restrictions. |
| Market research | Sold and off-market records, price/status history, DOM/CDOM, basic comparables. |
| Saved work and sharing | Saved searches, listing collections, email sharing, printable reports. |
| Alerts | New-listing and listing-change notifications; recent market activity. |
| Administration | Members, brokerages, offices, roles, permissions, access suspension. |
| Data integrity | Required fields, validation, permitted status changes, consistent calculations. |
| Accountability | Change histories (who, what, when); authorized staff corrections. |
| Basic compliance workflow | Flag listing problems and track their resolution. |
| Data exchange | Authorized imports, exports, controlled distribution; RESO interoperability as a design requirement. |
| Operations | Security, monitoring, backups, recovery, manageable updates. |

## 4. Deferred

- Elaborate CMA presentations.
- CRM and marketing automation.
- Full client collaboration portals.
- AI assistants and automated valuations.
- Advanced analytics dashboards.
- Built-in showing scheduling and transaction management.
- Public consumer and agent websites.
- Native mobile apps.
- Elaborate fine-processing functionality.
- Migrating an existing MLS's historical records into OSMLS: closed and ended
  listings, and past status and price changes with their original dates.
  Decided by the maintainer on 2026-11-21, when imports were scoped to new
  listings. It is better designed against a real MLS's source data. Until then
  OSMLS can support evaluation and new listing entry, and cannot take over an
  existing MLS's history.

Basic listing emails and shareable pages cover initial client delivery.

## 5. Version 0.1 scope

One workflow, complete and tested: **an agent creates a listing, another agent finds
it, and MLS staff inspect its history.**

In scope:

- Sign-in with three roles: listing agent, agent, MLS staff. Members, brokerages,
  and offices come from seeded synthetic data; there is no administration screen.
- Listing entry and editing with a core field set named after the RESO Data
  Dictionary, required fields, and validation.
- Status and price changes, limited to permitted status transitions.
- Basic photo upload. A listing demo without photos is not credible.
- Field-based search: address, listing number, city or postal code, price range,
  beds, baths, status.
- Listing detail view.
- Change history on every listing recording who changed what and when, visible to
  MLS staff, including staff corrections recorded as such.
- Synthetic demo data, automated tests for the workflow, setup documentation, and
  contribution instructions.

Out of 0.1, planned for later releases (see section 10):

- Map search (since added; see section 10).
- Documents and showing instructions (since added; see section 10).
- Sold-record research, DOM/CDOM, comparables (since added; see section 10).
- Saved searches, collections, email sharing, reports, alerts (since added; see
  section 10).
- Administration screens and access suspension (since added; see section 10).
- Compliance flags (since added; see section 10).
- Imports, exports, and a RESO Web API endpoint (since added; see section 10).
- Production operations: monitoring, backups, recovery.

## 6. License and repository

- License: Apache-2.0. Permissive, includes a patent grant, and familiar to the
  vendors and MLS organizations the project is meant to reach.
- Location: a public repository named `OSMLS` under the GitHub account
  `DanielPHarris`. It can move to an organization later without losing history.

## 7. Technical foundation

The stack was chosen after one evaluation, on 2026-11-18, that covered RESO's
toolkit and Data Dictionary.

### 7.1 Findings on RESO's tooling (2026-11-18)

- RESO publishes its tools at tools.reso.org and github.com/RESOStandards/reso-tools.
  They are TypeScript on Node.js 22+: a certification command-line tool
  (`reso-cert`), a metadata-driven reference server (Express, PostgreSQL, React),
  validation and OData parsing libraries. They are under active release; the latest
  listed were dated 2026-11-15.
- The reference server implements Data Dictionary 2.0 and Web API Core 2.1.0, with
  Add/Edit and EntityEvent.
- Data Dictionary edition (researched 2026-11-18): RESO certifies on 2.1, which was
  approved on October 5, 2026. Its certification tool treats 2.1 as the default
  and the only edition that certifies; a 2.0 run is a retest. The page on reso.org
  that still names 2.0 is out of date. RESO's policy is to certify on the latest
  minor edition, and a 2.2 release has been approved for the end of 2026.
- **The tools are not open source.** The repository's LICENSE is the RESO End-User
  License Agreement, not an open-source license. It grants a royalty-free license to
  use the standard inside one's products, bars redistributing it unaltered as a
  standalone product, grants no trademark license for "RESO", and does not address
  open-source redistribution. Membership and fees are not required by its text.
- Unknown: whether RESO's Data Dictionary metadata file may sit in an Apache-2.0
  repository, and what wording about RESO the project may use. The EULA is silent.
  This is a legal question; the reading above is not legal advice.

### 7.2 Stack

- **Language and runtime:** TypeScript on Node.js 22 or later, the same as RESO's
  tools, so their validators and certification tool can be run against OSMLS.
- **Application:** one Next.js web application serving both the screens and the
  server logic. No separate services in 0.1.
- **Database:** PostgreSQL, with SQL migrations kept in the repository. It is what
  RESO's reference server uses by default, and PostGIS covers map search later.
- **Change history:** an append-only audit table written in the same database
  transaction as every listing change, so a change cannot exist without its record.
- **Sign-in:** a self-hosted library inside the application, not a hosted identity
  service, so anyone can run OSMLS without third-party accounts.
- **Photos:** stored on local disk in 0.1.
- **Maps:** MapLibre GL JS, with the map source set by one MapLibre-compatible
  style URL. The default is OpenFreeMap's public service, which has no availability
  guarantee and may be discontinued without notice, so it is a demo default only.
  Listing locations are plain latitude and longitude columns. PostGIS is deferred
  until polygons or radius search are taken up; the effort to migrate will be
  assessed then.
- **Running it:** Docker Compose starts the application and database with synthetic
  data in one command. No dependency on any one hosting provider.
- **Tests:** unit tests for validation and status rules, plus one browser test that
  runs the whole 0.1 workflow.

### 7.3 How OSMLS relates to RESO

- Name fields and lookup values after the edition of the Data Dictionary that RESO
  currently certifies. That is 2.1.
- Do not copy RESO's code or metadata file into the repository. Do not build on the
  reference server.
- Use RESO's certification tool as an external check of the Web API endpoint.
  Done locally on 2026-11-20 (version 0.13.1), from outside the repository;
  docs/data-exchange.md gives the results and their limits.
- Describe the project factually ("field names and lookup values follow the RESO
  Data Dictionary 2.1"), with no RESO logo and no certification claim.
- The repository contains none of RESO's code or files, uses no RESO logo, and
  claims no certification, so neither unknown in 7.1 applies to what is published.
- Resolved 2026-11-18: OSMLS was first built against 2.0. Every field name and lookup
  value it uses was then compared with the 2.1 reference and is the same in both,
  so no code changed. The fields that 2.1 renamed are not ones OSMLS uses. 2.1 adds
  a tenth property type, "Commercial Real Estate", which OSMLS does not offer.
- Checked on 2026-11-20, by RESO's tool against a local instance: the data types
  of the fields the feed serves, and the Web API Core and Data Dictionary tests,
  which pass. Not checked: the tool's variations step, which needs RESO's
  service and credentials; HTTPS; fields outside the feed; and anything at the
  scale certification samples. OSMLS has not been submitted for certification.

Considered and not recommended: Python with Django, which provides sign-in,
administration screens, and history with less code but puts OSMLS on a different
runtime from RESO's tools; and forking RESO's reference server, which its license
does not clearly allow.

## 8. AI and legal boundaries

- Fair housing and licensing considerations belong in the core design.
- AI may assist licensed professionals; professional judgment and responsibility
  stay with them.
- AI must not independently represent clients or perform restricted brokerage
  activities.
- Consequential actions need authorization, permissions, and audit records.
- Routine user-configured automation, such as listing alerts, may run automatically.
- Restrictions are enforced in the application, not only in chatbot instructions.
- Human review alone does not establish legal compliance.
- No AI feature is needed for the initial core product. An optional one may be offered
  where OSMLS works fully without it, the MLS uses a provider account of its own, and
  the application, not the AI, decides what is shown. Item 14B is the first.

## 9. Public credibility

- The repository is public and welcomes contributions. See CONTRIBUTING.md.
- Attribution to the creator stays clear.
- Capabilities, testing, and limitations are documented honestly.
- No claim of production readiness or RESO certification unless established.

## 10. Roadmap

Done:

- Charter, scope, license, and stack decided (2026-11-18).
- Version 0.1 workflow built and tested (2026-11-18).
- Map search within the visible map area (2026-11-18). Drawing shapes, radius
  search, and automatic geocoding are not included.

- Listing documents and showing instructions, with access controls (2026-11-18).
  Not included: malware scanning, version retention, a download log, entry codes,
  and sharing outside the membership.

- Market research: sold search, days on market, and comparables (2026-11-19). Not
  included: any estimate of value, CMA reports, market statistics, non-MLS sales
  data, policies that take effect from a date, and a tool to link or unlink
  relistings by hand.

Next, in this order unless contributors and the maintainer agree otherwise:

1. Saved work, sharing, and alerts. Planned on 2026-11-19 as one phase in four
   slices, each with its own issue and pull request. The phase is complete only
   when all four are.

   | Slice | Delivers | Status |
   | --- | --- | --- |
   | 1 | Saved searches and collections, private to each member | Done 2026-11-19 (issue #12) |
   | 2 | Printable reports, in an agent copy and a client copy | Done 2026-11-19 (issue #14) |
   | 3 | In-app activity: what is new and changed for each saved search | Done 2026-11-19 (issue #16) |
   | 4 | Email sharing with client-safe share pages, and scheduled email alerts | Done 2026-11-19 (issue #18) |

   Three rules hold across the phase:

   - **Alerts are not finished at slice 3.** Slice 3 delivers notifications inside
     the application. Scheduled email alerts remain outstanding until slice 4.
   - **The client boundary starts in slice 2.** A client printout carries
     information outside the MLS. Client copies are built from an explicit list of
     permitted fields, and slice 4's share pages reuse that same list. Agent copies
     show only what the requesting member may see.
     The list is `src/lib/rules/client-copy.ts`. Which statuses a client copy
     includes, and leaving days on market and original list price off it, are
     starting product defaults set there, not access rules.
   - **Saved work does not grant access.** Saved searches and collections belong
     to their creator, with ownership checked on every read and change. Opening
     one applies the member's current account status and current listing
     permissions.

   Email settings, link expiry, revocation, and retention were settled in slice 4's
   issue (#18).

   Decided by the maintainer on 2026-11-19: in this phase scheduled alerts go to
   the member who owns the saved search, and email to clients is manual sharing.
   Scheduled email to clients is deferred and has no place in the order below
   yet.
2. Administration screens and access suspension. Planned on 2026-11-19 as one
   phase in three slices, each with its own issue and pull request. The phase is
   complete only when all three are.

   | Slice | Delivers | Status |
   | --- | --- | --- |
   | 1 | Member administration and access suspension | Done 2026-11-19 (issue #20) |
   | 2 | Offices and brokerages: create, edit, deactivate, and move members between them | Done 2026-11-19 (issue #23) |
   | 3 | Finer-grained staff permissions, and market-time settings changed without a redeployment | Done 2026-11-20 (issue #25) |

   All three slices are done, so this phase is complete. Members are suspended,
   never deleted, because history refers to them.

   Decided by the maintainer on 2026-11-19 for slice 1: a member sets their own
   password through a one-time emailed link and there is no self-service reset;
   a suspended account can still sign in and is then refused everything; and a
   suspended agent's listings stay as they are.

   Decided by the maintainer on 2026-11-19 for slice 2: a brokerage is a main
   office with branches, one level deep, with no separate record; an office with
   active agents cannot be deactivated; a moved agent's listings stay with the
   office recorded on them; and access stays per office, not per brokerage.

   Decided by the maintainer on 2026-11-20 for slice 3:
   - Four capabilities, held per account, with no custom roles or groups.
   - A new staff account starts with none, and making staff an agent clears
     theirs.
   - Every active staff account keeps its powers over listings and documents;
     the capabilities divide administration only.
   - An administrator may give up managing staff while another active
     administrator remains.
   - All six market-time settings are editable, including the time zone.
   - A change recalculates every listing's figures, with no effective dates and
     no stored snapshots.
   - Accumulating statuses never include Closed, Canceled, Expired or Withdrawn,
     and the relisting gap is 0 to 365 days.

   Decided by the maintainer on 2026-12-10, after a review found that nothing
   limited how many passwords could be tried at the sign-in form (issue #58):
   - After five wrong passwords for one email address within 15 minutes,
     further sign-in attempts on that address are refused, the right password
     included, until the earliest is 15 minutes old.
   - Accepted for the synthetic demonstration, knowing that someone who knows
     a member's address can deliberately keep them locked out, and that a
     password link does not lift the limit. It has not been decided for use
     with real members.
   - It does not address one password tried against many addresses, or a
     flood of requests.

3. Compliance flags. A tool to correct a wrongly linked relisting belongs here.
   Done 2026-11-20 as one issue and one pull request (issue #27).

   Decided by the maintainer on 2026-11-20:
   - Any active member may flag any listing they can open, up to 20 a day by
     calendar day in the MLS time zone.
   - Who raised a flag is given to compliance staff only, never to the listing
     side; the listing agent and listing office see the flag, its description,
     and its closing note.
   - A flag never changes, hides, or penalises a listing; a closed flag is
     final; and there is no email about flags.
   - "Manage compliance" is a fifth capability, given on upgrade to accounts
     that hold "Manage staff".
   - A link staff make by hand settles only that two listings are the same
     property; the market-time settings still apply, and it cannot pass a sale
     of the property.
   - Members see the resulting figures, not that staff set them.
4. Imports, exports, and a RESO Web API endpoint, checked with RESO's certification
   tool. Any export a member makes must apply the document and showing access rules.
   (The full export of item 15 is not one of these: it is the MLS's own copy of
   everything, made by whoever runs the installation.)
   Planned as one phase in three slices, each with its own issue and pull
   request. All three are done, so this phase is complete:

   | Slice | Delivers | Status |
   | --- | --- | --- |
   | 1 | A read-only RESO Web API endpoint with bearer tokens, and RESO's certification tool run against it | Done 2026-11-20 (issue #31) |
   | 2 | Controlled distribution: more than one kind of feed, and file export of search results | Done 2026-11-20 (issue #33) |
   | 3 | Imports of new listings through the same validation and history as hand entry | Done 2026-11-21 (issue #35) |

   Decided by the maintainer on 2026-11-20 for slice 1:
   - Three slices, in the order above.
   - The feed is a new distribution policy: every listing status and the fields
     on its allowlist, and never documents, showing instructions, or lock box
     details.
   - Member records are agents only, with name, member ID, status and office,
     and without email or phone.
   - Access is by bearer token for each data consumer, with one fixed
     allowlist, not by member sign-in.
   - Days on market and cumulative days on market are served as worked out at
     request time, and can be filtered and sorted on.
   - "Manage data access" is a sixth capability, given on upgrade to accounts
     that hold "Manage staff".
   - A page holds at most 200 records.

   Decided by the maintainer on 2026-11-20 for slice 2:
   - Two feeds, full and public display, with no feeds defined by staff and no
     choice of fields for one consumer.
   - The public display feed carries Active, Active Under Contract, Pending and
     Closed listings with the client-copy fields; a sale price and date only
     for Closed listings, to responses and queries alike; and agents and
     offices only where they have a listing in it, by name.
   - A consumer's feed is fixed when it is added; changing it means revoking
     and adding another. Existing consumers are on the full feed.
   - Amended by the maintainer on 2026-11-29: the public display feed also
     carries a listing's saved map pin (Latitude and Longitude), exactly as
     stored, for every listing the feed carries, so that a consumer can map a
     listing. The feed is otherwise still the client-copy fields, and a client
     copy itself is unchanged.
   - Members may export a search's listings as CSV in an agent kind and a
     client kind, from the up-to-100 listings a search reads, with no showing
     or lock box details in either.
   - Any active member may export, with no new capability, and every export is
     recorded.

   Decided by the maintainer on 2026-11-21 for slice 3:
   - Imports create new listings only: no updates, and no historical or ended
     listings. Migration is deferred (section 4).
   - The file is CSV with fixed Data Dictionary column names; an unknown column
     refuses it.
   - Staff import on behalf of agents, each row naming its listing agent, and
     the listing's history records the staff member and the import.
   - "Import listings" is a seventh capability, given on upgrade to accounts
     that hold "Manage staff".
   - A source identifier already imported from the same source is refused, the
     source's name compared without regard to case or spacing. A row for a
     property that has a listing that has not ended, or that shares its
     property with another row, is left out and reported.
   - A commit creates exactly the rows the preview accepted, all or nothing.
   - A file holds up to 500 rows. An uncommitted preview is unavailable after
     24 hours and deleted at the next scheduled clean-up.
   - Imported listings count as new listings for saved-search activity and
     alerts.
5. Production operations: monitoring, backups, recovery. Measuring what committing
   listing changes one at a time costs under load belongs here.
   Complete, as one phase in three slices, each with its own issue and pull
   request:

   | Slice | Delivers | Status |
   | --- | --- | --- |
   | 1 | Backup and recovery, proved by a restore drill in which the database and the uploaded files are restored together | Done 2026-11-21 (issue #37) |
   | 2 | Monitoring: health checks, failure reporting, and a status screen | Done 2026-11-21 (issue #40) |
   | 3 | Performance: the measured throughput and latency of listing changes, which commit one at a time | Done 2026-11-21 (issue #42) |

   The phase is proved locally, in the Docker Compose setup the project ships.
   That shows the mechanisms work. It does not show that a hosted installation
   is protected. Left to an installation, and not built here: TLS in front of
   the application; copying backups off the machine and encrypting them (both
   possible locally, and left out by choice); point-in-time recovery; running
   the scheduled command from a real scheduler; an independent monitor that
   notices when the machine, or the scheduled command itself, has stopped; log
   shipping and paging; secrets management; sizing; and object storage for
   files.

   Decided by the maintainer on 2026-11-21 for slice 1:
   - Three slices: backup and recovery, monitoring, performance measurement.
   - The phase is proved locally; what a hosted installation needs beyond it is
     listed above and not built.
   - The database and the files are kept consistent by never changing a file
     and deferring its deletion, with no maintenance pause. So a removed photo
     or document stays on disk until the next sweep, and in backups until they
     are pruned.
   - Backups go to a local directory, daily, keeping 14. Copying them off the
     machine and encrypting them are left out by choice.
   - A backup is restored only into an empty database and an empty media
     folder.
   - There is no point-in-time recovery: a restore loses everything since the
     last completed backup.

   Decided by the maintainer on 2026-11-21, after a defect found in slice 1
   (pull request #39): the sweep deleted every file its own database did not
   refer to, so two databases using one media folder would have deleted each
   other's files.
   - Backups continue, but the sweep deletes nothing until the media folder
     has been given to one database with `pnpm media:claim`. Until then removed
     files accumulate on disk.

   Decided by the maintainer on 2026-11-21 for slice 2:
   - Health checks are open without sign-in and reveal only ok or not ok.
   - Overdue backups are shown and reported but never fail readiness.
   - A backup is overdue after 26 hours and the scheduled command after 2
     hours, both configurable.
   - Reports go by email to one configured address: when a condition begins,
     every 24 hours while it lasts, and when it ends.
   - The status screen is for staff who hold "Manage settings"; there is no
     eighth capability.
   - Server errors are logged, one structured line each with no personal data,
     and are not stored, counted or emailed.
   - A database outage or a wrong schema version is not emailed from inside;
     it shows in the readiness check and the log.

   Decided by the maintainer on 2026-11-21 for slice 3:
   - The measurement calls the application's own listing functions directly,
     not the web server.
   - Writers of 1, 2, 4, 8, 16, 32 and 64, each run three times with the
     shipped pool of 10 connections; 16, 32 and 64 also with a pool as large
     as the writers.
   - A synthetic dataset of 10,000 listings, 200 agents and 20 offices.
   - The full timing exercise is run by hand and is not part of the checks. A
     small run is, and imposes no performance threshold.
   - Results are recorded in the README from one run on the maintainer's
     machine, with no pass or fail threshold.
   - Lock wait is timed by an instrumented trigger in the benchmark's scratch
     database only.
   - Nothing about how listing changes are committed was changed. What to do
     about the figures is a separate decision and is not on this roadmap.

Agreed by the maintainer on 2026-11-20: this roadmap ends with items 4 and 5,
data exchange and then production operations, in that order. What section 4
defers stays outside it unless the maintainer changes the scope. Finishing the
roadmap is not production readiness: the maintainer's hosted instance is a
demonstration with synthetic data (since 2026-11-29), and wider
browser and device testing, a security review, and the fair-housing design
requirements below would still be needed before that could be said. Items 4
and 5 are complete, and so is that roadmap, as of 2026-11-21.

The maintainer has since added one phase:

6. Listing field definitions. Describe a listing field as data, and have entry,
   validation, search and change history work from the description. A new field of a
   kind OSMLS understands then needs no programming and no database change. Proved
   with a few fields for homes and land, not by rewriting the fields OSMLS has.

   Where this leads: MLS staff browse the standard fields of the RESO Data
   Dictionary and turn on the ones their market needs, without a developer
   ([configurable listing fields](docs/proposals/configurable-listing-fields.md),
   [Data Dictionary catalog](docs/proposals/reso-dictionary-catalog.md)). Neither is
   part of this phase. The phase must not stand in their way.

   Approved by the maintainer on 2026-12-15 (issue #64).

   Three slices, built in order on one branch and reviewed after each, with one pull
   request for the phase. If slice 1 shows the approach does not work, the phase stops
   there. The phase is complete only when all three slices are.

   | Slice | Delivers | Status |
   | --- | --- | --- |
   | 1 | Field descriptions for all four kinds of field named below, proved with number of stories and garage spaces, and search by property type and by those two fields | Done 2026-12-15 (issue #64) |
   | 2 | Full, three-quarter, half and quarter bathrooms; whether there is an association, and up to two fees each with its frequency, searched by the month; land listings no longer asked for bedrooms and bathrooms | Done 2026-12-15 (issue #64) |
   | 3 | Private pool, yes or no, added to a running installation by its description alone | Done 2026-12-15 (issue #64) |

   How fields are kept:
   - **The fields OSMLS has today stay as they are,** each with its own database column:
     status, price, parties, dates, location and the rest.
   - **New descriptive fields are kept together** in one structured column, checked
     against their descriptions. Four kinds in this phase: number, amount, yes or no, and
     one choice from a list. A number says what it goes up in: 1 for stories, 0.5 for
     garage spaces, so that 2.5 is accepted.
   - **Descriptions live in the installation's database,** named after the Data
     Dictionary and written for OSMLS, not copied from RESO's files. In this phase an
     operator loads them with a command. There is no screen for staff.
   - **A field's meaning does not change.** Its kind cannot be changed once it is in
     use. Retiring a field keeps its values and history.
   - **Not every field can be added this way.** Being of a known kind is not enough. A
     field that needs its own calculation, a link to other records, or a rule tying it
     to another field still needs programming. In this phase that covers a bathroom
     breakdown agreeing with the total, a fee having a frequency, and comparing dues by
     the month.

   Rules across the phase:
   - **Which questions apply depends on the property type.** Stories, garage spaces,
     the bathroom breakdown and the pool are for Residential. The association questions
     are for Residential and Land. The other seven types keep today's form.
   - **Unanswered is not zero, and not "no".** It is stored and shown as unanswered. A
     search on a field leaves out listings that do not answer it.
   - **Nothing is invented.** Existing listings gain no values, and a land listing
     already recorded with 0 bedrooms keeps it. All stay readable and editable.
   - **What an association fee means.** No association is different from an association
     without dues, and both from not saying. Fees are searched by the month. A second fee
     that was not given adds nothing, so the monthly figure is called the total of the fees
     reported. One-time charges and a third fee are not recorded.
   - **Adding a field does not publish it.** At first the new fields are shown to
     signed-in members only. They are not in either data feed, client copies, a member's
     file export or file import. Adding one to any of those is a separate decision.
   - **What exists keeps working:** imports, exports, reports and both feeds. A land
     listing with no bedroom count appears in them as blank.
   - **Saved searches keep their meaning** when a description changes. If a field they
     use is retired, the owner is told, and the search never quietly returns more.

   The phase is done when tests cover all of that, and slice 3 adds the pool field to a
   running installation with no change to application code, no change to the database's
   structure and no redeployment, and it can be entered, checked, searched and seen in
   history. The yes or no kind is built and tested in slice 1, so that slice 3 adds a
   field and nothing else.

   All three slices are done, so this phase is complete. For slice 3 the pool field was
   loaded into a running local copy on 2026-12-15 from
   [fields/private-pool.json](fields/private-pool.json). The same server process went on
   running the same build, and no table or column changed. The field was then asked of
   homes and not of land, answered yes, no and not at all, searched, saved in a search,
   and found in change history, and was absent from a client report and an exported file.
   It is not loaded into an installation unless its operator loads it. One limit was
   known: each described field added a box to the search page, which would not suit an MLS
   with many fields. Phase 7 removes it.

   Tried first, outside OSMLS, on 2026-12-15: a throwaway database in which yes/no and
   multiple-choice fields were added by description alone and then worked in
   validation, search and history. With 100,000 made-up listings of 122 such fields on
   one laptop, searches took about 45 to 60 ms, against about 20 ms for ordinary
   columns. It did not try the entry form, feeds, reports, or many people at once. One
   cost is known: the database checks an ordinary column by itself, and will not check
   these values field by field, so the application has to on every way in.

   Not included: a screen for staff to manage fields, RESO's dictionary files, moving
   existing fields, private drafts, broker access, drawing on a map, client emails,
   migration, and anything with AI.

7. Search usability. Make the search page quick to use however many fields an MLS has.

   Approved by the maintainer on 2026-12-15, after trying a clickable prototype. Two
   steps on one branch, reviewed after each, with one pull request for the phase. The
   phase is complete only when both are.

   | Step | Delivers | Status |
   | --- | --- | --- |
   | 1 | The search itself: one box for address, city, ZIP code or listing number; the true total and reading past the first 100; every match's place on the map; listings that left one question blank, counted apart; living area, lot size and year built, and an upper limit for bedrooms and bathrooms; sales in the last 30 or 90 days, 6 or 12 months | Done 2026-12-15 |
   | 2 | The page, for computer and phone: the commonest filters in view and any other searchable field picked from a list, results beside the map, and a map that page scrolling does not zoom | Done 2026-12-15 |

   Rules across the phase:
   - **A blank answer is not a match.** A listing that fits everything asked except one
     question it left blank is shown apart, with the question named. One with a wrong
     answer, with two blanks, or that the question is not asked of, is not shown there.
     Saved searches, alerts, reports and exports hold matches only.
   - **The map shows every match that has a location,** however much of the list has loaded.
   - **A period moves and a date does not.** A saved search for the last 90 days means the
     90 dates that end on the day it is run, that day included. Dates typed in stay as typed.
   - **What exists keeps working:** saved searches and old addresses with the same meaning,
     searching the visible map area, a member's own listings, closing prices, association
     dues, every sort order, and collections, reports and exports with the limits they have.
   - **A searchable field added by its description appears in search** with no programming.

   Both steps are done, so this phase is complete. The maintainer tried the page in Safari
   on a Mac and on an iPhone on 2026-12-15; the automated browser tests use Chromium only.
   The site's menu on a phone was put behind one button at the same time.

   Not included: plain-language search, drawing on the map, searching by distance, new
   listing fields, and a screen for staff to manage fields.

8. Private drafts and photos. An agent starts a listing with whatever is known, finishes
   it over time in private, and publishes it deliberately with its photos in place.

   Approved by the maintainer on 2026-12-16, after trying a clickable prototype with
   today's questions and with 176. Three steps on one branch, reviewed after each, with
   one pull request for the phase. The phase is complete only when all three are.

   | Step | Delivers | Status |
   | --- | --- | --- |
   | 1 | Photos on a listing: several added at once, put in order, and the main one chosen | Done 2026-12-16 |
   | 2 | Drafts: saved automatically, listed under My drafts, showing what is left to finish, with their own photos; and the entry form as one page of sections that fold, with a way to find a question | Done 2026-12-16 |
   | 3 | A review screen, and publishing as Coming Soon or Active. From here every listing entered by hand begins as a draft | Done 2026-12-17 |

   Rules across the phase:
   - **A draft is private.** Only the agent who started it can see it, its photos
     included. It appears nowhere a listing appears.
   - **A draft can begin with anything:** an address, a parcel number, a photo, one fact.
     Nothing is filled in for the agent, the property type and contract date included.
   - **Saving does not refuse a fact.** An incomplete or mistyped one is kept and marked.
     Authorization and the limits on files still apply. The page always says whether the
     work is saved, and a second window cannot silently overwrite the first.
   - **Publishing uses the rules of the day,** waits for photos still being added, and
     cannot create two listings from one draft. Only the version that was reviewed is
     published: a draft changed since, on any device, has to be reviewed again.
   - **Time in a draft never counts as market time.** Once published, the MLS's own
     market-time settings apply.
   - **Sections belong to the MLS.** A field's description can name its section, and a new
     name needs no programming.
   - **A listing already published keeps its Save button,** because members see each
     change at once.
   - **A draft stays until its agent deletes it.** It records when it was made and last
     changed. Its photos' files are then removed by the sweep that follows a backup, and
     until then neither the sweep nor a backup may lose them.
   - **Room is left for other sources of facts.** Each answer can be saved without the
     others, and where it came from and whether the agent confirmed it can be recorded
     beside it later. What an agent typed is the agent's, and no later source may replace
     it silently.

   All three steps are done, so this phase is complete. The maintainer tried each on a Mac
   and an iPhone, the last of them from a draft changed on one while it was being reviewed
   on the other to the listing found by an agent of another brokerage. The automated
   browser tests use Chromium only. One limit is known: if a phone closes the page while it
   has no connection, what was typed since the last save is lost, though the page says it
   is not saved.

   Not included: deleting old drafts automatically, expiration dates, captions, documents
   in drafts, access to drafts for brokers or staff, new listing fields, connections to
   outside data, where each value came from, and anything with AI. What was worked out for
   them is kept in [private listing drafts](docs/proposals/private-listing-drafts.md) and
   [assisted listing entry](docs/proposals/assisted-listing-entry.md).

9. Independent installation. Someone who has never spoken to the maintainer can download
   OSMLS, install it and begin setting up their own MLS.

   Approved by the maintainer on 2026-12-17. Three steps on one branch, reviewed after
   each, with one pull request for the phase. The phase is complete only when all are.

   | Step | Delivers | Status |
   | --- | --- | --- |
   | 1 | A clean start: no demonstration data unless it is asked for, and a command that makes the first administrator | Built 2026-12-17 and reviewed |
   | 2 | Getting back in: "forgot password" by email for members, and a separate command for the operator to restore an administrator without email | Built 2026-12-17 and reviewed |
   | 3 | The installation guide, followed from the beginning on an empty system, and a tested upgrade | Built 2026-12-17 and reviewed |

   Rules across the phase:
   - **The first administrator is made once.** When there is any member, the command
     refuses. Restoring access works only on an administrator's account that exists, never
     makes one of an agent, and leaves a record.
   - **No password is typed into a command.** Each gives a link that works once.
   - **OSMLS still works without email.** Staff can pass a password link on by hand.
   - **"Forgot password" tells nobody who has an account,** limits repeated requests, and
     never restores a suspended member.
   - **Existing installations keep their members, listings, settings and files.**
   - **Nothing from the demonstration shows in a real installation.**

   Added by the maintainer on 2026-12-17, after trying steps 1 and 2: every screen says what
   happened in one consistent way, and a form that is refused keeps what was typed. Built
   2026-12-17 and reviewed.

   This makes OSMLS independently installable. It does not make it ready for an MLS to
   depend on.

   Tried so far only on one Mac, by those who wrote the guide
   ([what has been tried](docs/installation.md#what-has-been-tried)). A Linux server, a real
   web address, and someone following it who did not write it are still to come.

   Not included: two-step sign-in, a screen for staff to manage fields, broker access,
   backups kept elsewhere, and migration.

10. The listing record. A listing's record is complete and stays true: a wrongly entered
    original price can be corrected, a sale names the buyer's side, and a listing leaves
    the market when its agreement ends.

    Approved by the maintainer on 2026-12-18. Five steps on one branch, reviewed after
    each, with one pull request for the phase.

    | Step | Delivers | Status |
    | --- | --- | --- |
    | 0 | An agent who has left a brokerage can no longer change its listings, or read what only the listing agent may. Changing an office's brokerage needs a reason, and confirming where it holds open listings | Built 2026-12-18 and reviewed |
    | 1 | MLS staff can correct a listing's original list price, as a correction and not a price change | Built 2026-12-18 and reviewed |
    | 2 | A sale says who represented the buyer: an agent of this MLS, an agent outside it, or no agent. Prices are checked to the cent as written | Built 2026-12-18 and reviewed |
    | 3 | Every new listing records when its agreement ends, shown only to the listing agent and MLS staff. History can record a change OSMLS made by itself, with the rule applied | Built 2026-12-18 and reviewed |
    | 4 | A listing is marked Expired by itself when its agreement ends, by rules MLS staff set, and its agent is told beforehand and afterwards | Built 2026-12-18 |

    Rules across the phase:
    - **The date an agreement ends is confidential.** It is kept apart from the listing, so
      nothing that reads a listing can pass it on, and is in no feed, report or member's
      export. It is in a backup, and in the full export of item 15: both are the MLS's own
      copies of everything it holds.
    - **Which statuses expire, and when, are settings and not program code,** because MLSs
      differ. By default a listing that is on the market, held or withdrawn expires at the
      end of the agreement's last day, and a sale in progress never does by itself.
    - **A change of rule never reaches back.** A listing already past its date when a rule
      changes is left as it is, for MLS staff to deal with.
    - **OSMLS acts under its own name.** A change it makes by itself is recorded as its
      own, with the rule in words and the version of the settings. It is never given a
      member's account.
    - **An agreement's end takes effect at the end of its last day, in the MLS's time
      zone,** however late the listing is marked. Searches and feeds show the earlier
      status until then, about an hour at most as shipped.
    - **A listing entered before this phase has no date,** and never expires by itself.

    This is the first rule in OSMLS made a setting because MLSs differ on it. It does not
    make every rule a setting: evidence that MLSs really differ decides each one.

    Not included: a broker role, or passing a listing to another agent; agents bringing
    back their own expired listing; concessions and financing; reminders of an overdue
    closing, and any other automatic status change; telling outside systems that a listing
    has left the public feed; which status changes an agent may make, as a setting.

11. Authority. A brokerage's own people run its listings: a responsible broker and
    managers answer for them, a listing changes hands on record, an agent can have an
    assistant, and an office can be closed in one sitting.

    Approved by the maintainer on 2026-12-18. Seven steps on one branch, reviewed after
    each, with one pull request for the phase.

    | Step | Delivers | Status |
    | --- | --- | --- |
    | 1 | A brokerage is a record, and each listing records the brokerage that holds it, the office that services it and its agent. Regrouping offices no longer moves a listing | Built 2026-12-18 and reviewed |
    | 2 | Positions in a brokerage (responsible broker, manager, administrator), held for an office or the whole brokerage, and brokerage staff as a kind of member | Built 2026-12-18 and reviewed |
    | 3 | A position gives authority over the listings it reaches, recorded with each change. The responsible broker and managers are shown when an agreement ends. Where the agent cannot be told of an expiry, the responsible broker is told in their place | Built 2026-12-18 and reviewed |
    | 4 | Who may make each change of a listing's status is a setting: the agent, the office, or MLS staff | Built 2026-12-18 and reviewed |
    | 5 | A listing is reassigned within its brokerage by whoever answers for it, or transferred to another brokerage by MLS staff on recorded authorization | Built 2026-12-19 and reviewed |
    | 6 | Assistants, appointed as the MLS's setting says, with one agent's own listings and nothing more | Built 2026-12-19 and reviewed |
    | 7 | An office is closed in one sitting: its people moved or suspended and its listings dealt with, all of it or none of it | Built 2026-12-19 and reviewed |

    Rules across the phase:
    - **A listing never moves by itself.** Not when its agent leaves or is suspended, not
      when its office changes brokerage, and not when a position ends. Each change of
      hands is made by a person, with a reason, and is in the listing's history.
    - **A position is something a person holds, not a kind of account.** A responsible
      broker is replaced with no listing, member or permission touched but the position.
    - **OSMLS never works out who a responsible broker is.** Until staff appoint one there
      is none, and an installation that upgrades behaves as before until someone is.
    - **Authority is read when it is used.** It ends at once with the position, a
      suspension, or either the person or the listing's office leaving the brokerage. A
      form opened before and sent after saves nothing.
    - **What was reviewed is what is done.** A transfer, a bulk reassignment and the
      closing of an office are each held to what the person was shown. If it has changed,
      nothing is saved and they look again.
    - **An assistant has one agent's own listings.** Nothing from a position that agent
      holds, nothing the agent may not do, and nothing passed along.
    - **The date an agreement ends** is shown to the listing agent, the responsible broker
      and managers, and MLS staff. Not to an administrator or an assistant.
    - **Every access decision is made on the server,** and each new power is tested for
      someone it is given to and for someone it is not.

    Two more rules became settings because MLSs differ on them: who may make each status
    change, and how an assistant is appointed. As installed, each gives nobody anything
    they did not have.

    The maintainer walked through an agent changing firms, an agent suspended, and an
    office closing, by hand, on 2026-12-19. What that found was corrected: the closing
    screen was rebuilt around ticking people and listings and acting on those ticked,
    each listing needing a new agent can be given to a different one, and four messages
    that were wrong, late or missing were put right.

    Not included: brokers appointing people to positions, or releasing and accepting
    transfers themselves; teams; an MLS's own names for statuses; an agent or broker
    bringing back an expired listing; an assistant entering new listings; telling MLS
    staff when a brokerage is left with no responsible broker able to act; licence and
    membership data.

12. Who sees a listing. The seller decides who sees the listing, and every place a
    listing can leave OSMLS honours it.

    Approved by the maintainer on 2026-12-20. Five steps on one branch, reviewed after
    each, with one pull request for the phase.

    | Step | Delivers | Status |
    | --- | --- | --- |
    | 1 | The seller's two choices on a listing: who it is seen by (everyone, members only, or the listing brokerage only), and whether the address is shown publicly. Set on the listing form and recorded in its history | Built 2026-12-20 and reviewed |
    | 2 | Both feeds honour them. The public feed leaves out a listing kept from the public; for a withheld address it sends no address line and no map position, a five-digit ZIP code, and `InternetAddressDisplayYN` | Built 2026-12-20 and reviewed |
    | 3 | A log of changes a feed's reader can follow (the standard's EntityEvent resource), written by the database, so a reader learns that a record changed or left without reading everything again | Built 2026-12-20 and reviewed |
    | 4 | Listings filed for their brokerage alone. A setting, off as installed | Built 2026-12-20 and reviewed |
    | 5 | Guides for agents, staff and whoever reads a feed, and the proofs: that a reader can keep a true copy, and the scenarios walked through | Guides written and reviewed 2026-12-20. One reader proved over HTTPS on 2026-12-20. Deployed to the hosted demonstration on 2026-12-22 and checked there with one outside reader on 2026-12-24. Still to do: a month-long rehearsal with five readers, and a walk through by hand |

    Rules across the phase:
    - **One place decides.** What each kind of reader may see is written once, and
      searches, counts, reports, exports, client links, saved work, photos, documents and
      both feeds go through it.
    - **Who sees a listing is separate from its status.** Coming Soon stays a status.
    - **A listing kept from the public is not counted, listed or given a place** in
      anything a client sees, and a client link to it stops working.
    - **A withheld address is withheld from the public, not from members.** It is left
      out of the public feed and of anything a client sees. Members, and a reader of the
      full feed, still get the whole address.
    - **A withheld address takes the map position with it,** since the position gives the
      address away. City, state and a five-digit ZIP code stay.
    - **A brokerage-only listing is in no feed,** and outside its brokerage it is not
      found, counted, linked, exported or shown. MLS staff still see it. Whether an MLS
      allows such listings is a setting, and as installed nothing changes for anyone.
    - **Each choice is made by a person and is in the listing's history.** Choosing the
      listing brokerage only asks the person to confirm the seller's signed instruction.
      OSMLS does not check a document.
    - **No document's key appears in the log of changes.**
    - **A brokerage-only listing does not count toward another listing's cumulative
      days on market.**

    An independent reader, written for the purpose and using nothing from OSMLS, kept a
    copy of each feed, using the log of changes and fetching each record by its key, through an address being withheld, a listing
    being withdrawn, a price change, a cancellation and their return, over plain HTTP and
    over HTTPS with pages and photos (2026-12-20). That was one machine, 55 synthetic
    listings and a reader written by the same hand as the feed.

    On the hosted demonstration (deployed 2026-12-22), a separate reader, built apart
    from OSMLS and supplying a demonstration broker's website, accepted the feed's new
    address field and recognized the log of changes without anyone stepping in. It did
    not read the log: it went on finding withdrawn listings by comparing the feed with
    its own copy. Four changes were then made through the
    listing form and checked on that website after the reader next fetched
    (2026-12-23 and 24): with an address withheld, the home stayed listed without its
    address or map position and kept its photos; a withdrawn listing left the website,
    and links to its page and photos saved beforehand stopped working; two withdrawn
    at once left the same way; and with every choice put back, all ten homes returned
    with the same links and photos as before. That was ten synthetic listings and one
    reader. The reader was set to fetch every six hours, and each change was checked
    after its next scheduled fetch.

    Still to be done: a month-long rehearsal with five readers, and a walk through the
    scenarios by hand. So far a script has driven the real screens.

    For anyone who already reads the public feed: it has a new field, and a listing can
    now leave it while still active. The data exchange guide says what a reader is
    expected to remove.

    Not included: rules about held-back listings, such as time limits or public marketing
    ending an exclusive; a listing kept out of the MLS altogether; choosing fields or
    listings for one particular reader; sending to portals; a brokerage opting all its
    listings out of public display; the seller's choices on automated valuations and
    visitor comments; writing through the feed; a push to readers.

13. Account security. An account is hard to take over and safe to recover, and staff
    can see what one did.

    Approved by the maintainer on 2026-12-25. A trial first, then four steps on one
    branch, reviewed after each, with one pull request for the phase.

    | Step | Delivers | Status |
    | --- | --- | --- |
    | 0 | A trial of the sign-in library's second step, called the way OSMLS calls the library, before anything was built on it | Done 2026-12-25 |
    | 1 | What a password must be: 15 characters, not commonly used or breached, not the member's own name or address. A member changes their own. A password from older rules that does not meet these is replaced at its owner's next sign-in; one that does is left alone | Built 2026-12-25 and reviewed |
    | 2 | A record of each account's sign-ins and security changes, which cannot be altered. Locking down an account believed stolen | Built 2026-12-25 and reviewed |
    | 3 | A second step at sign-in: an authenticator app, recovery codes, a trusted device, replacing and turning off, a reset by staff, and the MLS's rule about who must have one | Built 2026-12-25 and reviewed |
    | 4 | Instructions to the browser on every answer, guides for members, staff and installers, and the proofs | Headers and guides built 2026-12-25 and reviewed. Passwords and two-step sign-in walked through by hand in Safari on 2026-12-25, with a code scanned by an iPhone; lock-down, the staff reset and the MLS's rule by automated tests only |

    Rules across the phase:
    - **A password is checked inside the installation, and is never sent to an outside
      service to be checked.** The list of refused passwords ships with OSMLS, as marks
      and not passwords. It was made from a public
      collection of 2015 and knows nothing chosen since: a floor, replaced with a release.
    - **No rules about capitals, digits or symbols, and no changes forced on a schedule.**
    - **A password that is merely too weak is not treated like one that is stolen.** The
      first still reaches the page where its owner replaces it. The second reaches
      nothing: the account is locked down, and its owner returns only by a link that
      staff send.
    - **An account meant to have a second step is never open to its password alone,**
      not while an authenticator is being replaced and not after staff reset one.
    - **Getting back in does not go round the second step.** A recovery code needs the
      password. An emailed link signs nobody in. After a reset by staff the member needs
      the link and their password together, and is let in only as far as setting a new
      authenticator up.
    - **Every guess counts once, wherever it is typed.** Codes are counted with
      passwords for the same address, and a right password does not start the count
      again: only a finished sign-in does.
    - **A trusted device gives a fresh code every 30 days,** counted from the last code
      the account gave and not from its last sign-in. The 30 days are the account's:
      a code given on one device starts them again for every device the member has
      trusted. An MLS can switch trusted devices off.
    - **Staff act on an account's security by the rule for everything else on it:**
      "Manage staff" for a staff account, "Manage members" otherwise, and never their own.
    - **OSMLS cannot check who someone is.** Before resetting a second step staff confirm
      it by a way set up beforehand, and that check is the only thing between the account
      and someone holding both its password and its mailbox.
    - **The requirement is on people signing in, not on software.** A feed's token is
      not asked for a code.
    - **As installed, nothing is asked of anyone** beyond the password rules: a second
      step is each member's choice until the MLS requires it.

    What was tried, and its limits. Automated tests drive the real screens through
    turning a second step on, signing in with it and with a recovery code, trusting and
    forgetting a device, and a member who has lost their authenticator and their
    recovery codes being let back in by staff. A member who has lost both their password
    and their authenticator is covered by a test of the code beneath the screens, not
    through them. Three
    things were shown by re-creating a state and not by doing two things at the same
    instant: a link from before a lock-down finishing after it, a second step replaced
    part-way, and a device trusted between a password link being sent and used. The
    code drawn for an authenticator was read back by the library that drew it and, once,
    by the operating system's own reader on a Mac.

    The walk through. On 2026-12-25 the maintainer walked through passwords and two-step
    sign-in by hand in Safari on a Mac, and scanned a code with an iPhone, which keeps
    the authenticator in its own Passwords. Lock-down, the reset by staff and the MLS's
    rule were not walked through by hand: they were run once more as automated tests in
    Chromium, at the maintainer's request. Three faults were found by hand and fixed:
    Safari put the member's email address in the box for a code; the set-up screen said
    nothing of what an iPhone asks; and a refused recovery code was answered in words
    meant for an authenticator's code. One finding is not a fault and is not fixed: a
    member can set up an authenticator, and it takes more care than most agents should
    be asked for. Several will not save their recovery codes. No MLS should require a
    second step of its agents on the strength of this phase alone.

    A change from what was approved, accepted by the maintainer: an account has one
    authenticator, kept as the sign-in library keeps it, and not a list of methods.
    Another kind of second step would be kept beside it, and that is to be shown when
    one is proposed.

    For anyone upgrading: a member whose password is shorter than 15 characters chooses
    a new one at their next sign-in, and nobody is locked out; a password that already meets
    the rules is untouched. The secret an
    installation was set up with must not change afterwards, since authenticators'
    secrets are kept encrypted with it.

    Not included: passkeys and sign-in by fingerprint or face, which are to be proposed
    separately; single sign-on through another organization; codes by text message or email; a
    list of a member's trusted devices; a policy on which scripts a page may run; and an
    independent security review, which this phase had to come before.

    **13B. Sign-in with a passkey.** An addition to this item, approved by the maintainer
    on 2026-12-27 after a trial outside the repository, and built as one pull request.
    A member signs in with their face, their fingerprint or their device's PIN.

    - **One tick box.** Under the Sign in button, shown only on a device that can do it:
      "Use my face or fingerprint to sign in next time". The usual sign-in completes, the
      device asks once, and the member arrives. Afterwards, Sign in with nothing typed
      uses the device. The password still works.
    - **Setting it up never stands in the way of a sign-in that succeeded.** A device
      that says no, or does not answer within 30 seconds, changes nothing.
    - **The device must have checked the person.** An answer from one that did not is
      refused, at set-up and at sign-in.
    - **Where the MLS requires a second step, a passkey is one by itself.** A member
      whose only second step is a passkey cannot sign in with their password alone.
    - **The same things are asked after a passkey as after a password:** locked down,
      reset and waiting, suspended. A sign-in with a passkey is in the account's record,
      and so is a refusal that concerns the account. Two refusals leave no record: a
      passkey the installation does not know, or one since removed; and a passkey that
      belongs to a different account from the address just typed, since nothing is
      wrong with that other account.
    - **Adding or removing one later asks for the password again,** and a code where the
      account has an authenticator. Locking an account down, a reset of the second step
      by staff, and restoring an administrator all remove passkeys.
    - **The sign-in page asks a device for nothing by itself,** only when the member
      presses something.

    What was tried, and its limits. Automated tests use a software device written for
    them, including one that skips the check of the person and one answering for another
    address, and the browser's built-in test device for the screens. It was tried by hand
    in Safari on a Mac with Touch ID, and with Face ID on an iPhone, the iPhone on the
    hosted demonstration, on 2026-12-27. One fault was found by hand and fixed: the page
    for a member who owes a second step opened by asking for an authenticator app above
    a card saying none was needed. It has not been tried on Windows or Android, or with
    a security key that plugs in, and no agent has yet set one up unaided.

    For anyone upgrading: a passkey belongs to the installation's web address. Changing
    that address afterwards leaves members' passkeys unusable, and each would have to be
    set up again.

    Not included: an account with no password; and any new way back into an account.
    This item's recovery codes and resets by staff stand unchanged.

14. Fair-housing reminders. The person writing a listing's remarks is reminded about
    common wording that describes who should live in a home, as opposed to the home.

    Approved by the maintainer on 2026-12-27 and built as one pull request. It is the
    first feature to act on section 8's requirement that fair-housing considerations
    belong in the core design.

    - **A standing line by the remarks box:** "Describe the property, not the people who
      might live there."
    - **Reminders from eleven built-in wording rules:** children excluded; who a home
      suits; religion; race, color and national origin; who lives nearby; a language
      required of a buyer or tenant; sex; disability; assistance animals refused;
      housing vouchers refused; age or marital status as a limit. Each looks for a short
      sequence of words, never a single word. A reminder quotes the writer's own words,
      says why they may matter and, where there is something better to write, suggests
      it.
    - **Advice only.** Changing the wording takes the reminder away. Leaving it and
      saving saves as before. Nothing is blocked, nothing is recorded, and no one is
      told. The same on a new listing, an edit and a draft.
    - **One setting for the MLS:** reminders on, as installed, or off; changed with a
      reason and kept with who changed it and when.
    - **A "Fair housing" category** when a member flags a listing, so that a concern
      reaches staff by the route they already use.
    - **When in doubt, no reminder.** An exception cancels only the match it touches, so
      a children's playroom and a church named as a landmark draw nothing. Two exceptions
      cover the whole description. Where it says in words that this is a community for
      older persons, wording about children, about who the home suits and about older
      people draws nothing; a bare "55+", as in "55+ acres", excuses nothing. Where
      living space is shared, as with a roommate, wording about sex draws nothing.

    What it is not. It is not a compliance check and does not decide whether a listing
    complies with the law. It does not understand meaning: wording it has no rule for
    passes without a word, and silence from it clears nothing. It does not look at
    photographs. It follows the federal Fair Housing Act's classes and also points out
    wording about age, marital status and housing vouchers; it does not know a state's
    or a city's law. Acting on a listing's wording is the MLS's decision.

    What was tried, and its limits. A sentence both ways for every rule and every
    exception is an automated test, and a browser test drives the real screens through a
    reminder, a rewording, a save, a flag raised and found by staff, and the setting
    turned off. On 300 remarks written to test it and kept unseen while the rules were
    written, it flagged none of 210 legitimate remarks, 31 of 60 plainly stated
    concerns, and none of 30 worded indirectly. Run once, unchanged, on about 11,800
    real residential sales descriptions from one market, it gave a reminder on 82, about
    1 description in 144. Those 82 were read in two reviews made with AI assistance, and
    the maintainer decided the kinds of wording on which the two disagreed: 43 were
    judged useful and 39 unnecessary, an unnecessary reminder on about 1 description in
    300. Most of the unnecessary ones used "family" of company, of gatherings or of a
    room. Two wordings were found to draw no
    reminder: "family-friendly neighborhood" and "families with children preferred".
    No working agent has yet said whether the reminders help. The scenarios were walked
    through in a real browser on the maintainer's behalf on 2026-12-29, not by the
    maintainer himself.

    Not included: a list of words an MLS can edit; automatic enforcement; notices to
    brokers; any record of which reminders a person saw; limits on occupancy;
    photographs; wording that only hints; and any outside service. Item 14B, below,
    adds an optional outside reader.

    **14B. Optional AI reading of remarks.** An addition to this item, approved by the
    maintainer on 2026-12-29 after the readers had been compared, and built as one pull
    request. An MLS that wants a better reader than the eleven rules connects an account
    of its own with an AI provider.

    - **A third choice in the MLS's setting:** off, the built-in rules, as installed, or
      an AI service. The third can be chosen only on a server that has a provider and
      its key, which the operator sets the way email is set up. The key is not in the
      database and no screen shows it.
    - **One reader at a time.** With AI reading on, the AI's reminder is shown and the
      rules' are not. The rules answer, with nobody doing anything, whenever the AI
      cannot: a time limit, an error, a refusal, an answer that cannot be checked, no
      key, or the month's limit reached. A failed request is not tried again.
    - **The AI decides little.** Whether to point something out, and which of the
      writer's own words. OSMLS shows nothing unless those words are in the remarks
      exactly, and writes the sentence around them itself. The instruction is fixed, as
      it was tested, and carries a version.
    - **Two providers, one model each,** the two that were tested. The MLS pays its own
      provider.
    - **A limit on use.** The MLS sets how many checks a month it allows. At the limit
      the rules answer until the next month, and staff are shown that it happened.
    - **What is sent:** the text of the public remarks box as it is typed, saved or
      not, and the instruction. Nothing else about the listing, the member or the MLS.
      Whatever the writer types there goes with it. The writer is told under the remarks
      box, before anything is sent, which service reads it; a page that named one
      provider sends nothing to another. Remarks already there when a page opens are not
      sent until they are changed. Only someone who may write those remarks causes a
      check.
    - **What is kept:** each month's counts. No remarks, no answers, and nothing about
      who saw a reminder.

    What was tried, and its limits. Automated tests cover every way the AI can fail to
    answer, the limit holding when many members write at once, and the real screens,
    using a stand-in provider that calls nobody. With real accounts at both providers,
    on a local copy and invented remarks, on 2026-12-30: an agent typed wording the
    rules have no rule for and was shown a reminder quoting it; with the key taken
    away the same screen gave the rules' reminder; and with a key the provider rejected
    the rules answered for that text. Before it was built, the rules were run once on
    about 11,800 real residential sales descriptions from one market, and each AI reader
    once on the same sample of about 2,100 of them: every description the rules flagged,
    others chosen as likely to be harder, and a random draw of the rest. Its figures for
    the whole set are estimates, counting each sampled description for as many as it
    stands for. By that estimate the recommended reader would give a reminder on about 1
    description in 40, against the rules' 1 in 144. The reminders were judged by an AI
    reviewer that was not told which reader had spoken, and by no person: about half of
    the recommended reader's were judged clearly useful, somewhat under half borderline
    and about 1 in 20 unnecessary, and it kept every one of the rules' reminders that
    reviewer judged useful. Every phrase it quoted in the sample was in the description
    exactly. On the 300 invented
    remarks it flagged all 60 plainly stated concerns, 21 of 30 worded indirectly, and
    1 of 210 legitimate remarks. About half of what it points out is borderline, and it
    reminds on some wording the maintainer would let pass. No working agent has judged
    any of this. How many checks a working MLS makes in a month has not been measured.
    Its scenarios were run in a real browser by a script, with a real provider and
    invented remarks only, on the maintainer's behalf and not by the maintainer himself.
    It was turned on at the hosted demonstration on 2026-12-31, with one provider and a
    limit of 1,000 checks a month.

    Not included: any other use of AI; an instruction an MLS can edit; a choice of
    model; both readers' reminders together; AI reading on as installed; a limit in
    money; and a judgment that a listing complies with the law.

15. Leaving, and handing over. An MLS can take everything it put in out of OSMLS, and can
    change who runs its installation.

    Approved by the maintainer on 2026-12-31 and built in steps, each reviewed before the
    next, beginning with a trial by hand that showed nothing is lost on the way out. It
    acts on section 1.3: leaving OSMLS should be as straightforward as adopting it.

    - **A full export.** One command, for whoever runs the installation, writes every
      table an MLS filled as a CSV file, with the photos and documents beside them:
      listings in every status and their history, members, offices and brokerages,
      drafts, saved searches and collections, flags, every setting with its earlier
      versions, and the record of what was done to each account. It begins as a backup
      does, from one snapshot and under the same lock, and uses the backup's own copying
      of files. It is complete or it does not exist, and OSMLS stays in use meanwhile.
    - **It describes itself.** Each export carries a description for a person and the same
      for a program: how values are written, how records refer to one another, and what
      every table and column is. What a column means is written by hand. Its type,
      whether it must be filled in and what it refers to are read from the database the
      export is made from, so the description cannot fall behind.
    - **Every table and column is decided by name,** as exported or as left out, with the
      reason. One added later is neither until it is named, and the export refuses to run
      until it is.
    - **Left out on purpose:** passwords, second-step secrets and recovery codes, face or
      fingerprint sign-in keys, open sessions, and the hashes of keys and one-time links.
      They open the installation the export came from and are of use nowhere else.
    - **Everything else is in it, confidential or not:** the dates listing agreements end,
      documents whatever their permission, who raised a flag, and private drafts. It is
      the MLS's own copy of all it holds, made by whoever runs its installation. It is a
      different thing from the files members export from a search, which are unchanged
      and still leave these out.
    - **A check that needs no database,** for whoever is given an export: every file is
      there and unaltered, each table's file holds the records its manifest says, and no
      table the database held is unaccounted for.
    - **A guide to changing who runs an installation**
      ([docs/handoff.md](docs/handoff.md)): what an MLS should hold itself; handing over
      with the outgoing operator's help; taking over without it, with and without the
      settings file; and closing the former operator's ways in, which it says cannot be
      made complete.
    - **A command that signs everyone out,** for a backup that has just been restored,
      which holds whoever was signed in when it was made.

    What was done to show it:

    - In the tests, an export is loaded into an empty database and every exported table
      compared with its source, value by value: once on the demonstration data with
      awkward values added, and once on everything the browser tests leave behind, where
      a table with no record in it fails the test.
    - By hand, the same files were read by two programs that are not part of OSMLS and
      matched.
    - One export folder, and nothing else, was given to an AI reader that had not seen
      OSMLS. It checked the export and could load it, and it found one fault and several
      gaps in the description, which were corrected.
    - The guide was followed between two installations made side by side on one computer,
      as the installation guide makes them: a move to a new server, the same server
      changing hands, the settings file lost, and leaving.
    - A copy of the Las Vegas demonstration data was exported and checked. So was an
      invented MLS of 30,000 listings with 300,000 small stand-in photo files, 12 GB in
      all, twice: about five minutes to export and one to check each time, on one laptop
      doing nothing else.

    Not shown: that anyone outside the project can follow the guide or use an export,
    since no one has tried; anything on a Linux server, at a real web address, or with
    real photographs at a working MLS's size. The installation's secret cannot be changed
    without ending every member's second step and losing the list of people who asked
    for no more email, so at a handover it stays as it was; the guide says what that
    means.

    Not included: converting to or from another vendor's format; taking an export into
    OSMLS; scheduled, partial or encrypted exports; a screen for staff; changing the
    installation's secret; and making every member choose a new password at once.

Nothing else is planned here until the maintainer sets a new scope. Other ideas are
kept in [docs/proposals](docs/proposals/README.md) and are not commitments.

Fair-housing considerations (section 8) are a design requirement. Item 14 is the first
feature to act on them. It reminds the person writing; it does not check a listing for
compliance.
