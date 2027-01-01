# OSMLS

OSMLS is a self-hosted, open-source multiple listing service (MLS) for real estate
professionals and the organizations that support them.

> An MLS should be able to replace its technology provider without having to replace its technology.

That is the project's guiding principle. Its mission is in the [charter](CHARTER.md#1-purpose).

- **Agents** enter and update listings, search active and sold properties in a list
  or on a map, at a desk or on a phone, research comparable sales, keep saved
  searches, and share listings with clients.
- **MLS staff** manage members and offices, review compliance flags, and correct
  listings with an audit trail.
- **Operators** get a standards-based data feed, file import and export, backup and
  recovery, and monitoring.

It is a working application. Run it locally with sample data to evaluate those
workflows, or use it as a foundation for your own MLS. [Status](#status) says what
has and has not been validated.

## Try it

You need [Docker](https://docs.docker.com/get-docker/) and
[Git](https://git-scm.com/downloads).

```bash
git clone https://github.com/DanielPHarris/OSMLS.git
cd OSMLS
docker compose -f docker-compose.demo.yml up --build
```

Open http://localhost:3000 and sign in with a demo account. The password for all of
them is the `DEMO_PASSWORD` value in [.env.example](.env.example).

| Account | Role |
| --- | --- |
| `alex.rivera@osmls.example` | Agent, Harborview Realty (Demo) |
| `sam.whitfield@osmls.example` | Agent, Summit Line Properties (Demo) |
| `jordan.okafor@osmls.example` | Agent, Harborview Realty (Demo), the same office as Alex |
| `morgan.ellis@osmls.example` | MLS staff, holding every capability |
| `riley.chen@osmls.example` | Suspended agent: can sign in, but is refused everything |

- **Ports.** If port 3000 is taken, use another:
  `OSMLS_PORT=3300 docker compose -f docker-compose.demo.yml up --build`. The database is published on port
  5433; change that with `OSMLS_DB_PORT`, and match it in `.env` if you develop
  locally.
- **Email.** What the demo "sends" is caught, not delivered. Read it at
  http://localhost:8025 (`OSMLS_MAIL_PORT` and `OSMLS_SMTP_PORT` move the mail
  catcher's ports).
- **Secrets.** The ones in `docker-compose.demo.yml` and `.env.example` are for local
  demos only.

- **An MLS of your own.** The [installation guide](docs/installation.md) sets up an empty one,
  with none of this data.

### A five-minute walkthrough

1. Sign in as **Alex Rivera**. Choose **New listing**, fill it in, choose **Review**, and publish it.
   Then choose **Edit listing**, upload a photo, and change the price. Note the
   listing number.
2. Sign out and sign in as **Sam Whitfield**. Search for the listing number and open
   the listing. Sam can read it but cannot edit it or see its history.
3. Sign out and sign in as **Morgan Ellis**. Open the same listing: the change
   history at the bottom shows who entered it, the price change with old and new
   values, and the photo. Choose **Correct listing**, change a field, and try to
   save without a reason.

Then try the search, as any of them:

- It opens showing Active and Coming Soon listings. Open that filter and clear every box
  to search every status.
- Choose **More filters**, type "garage", and ask for at least 2. Listings that fit but
  never said how many are counted beside the matches: open them to see which.
- Make the window as narrow as a phone, or open it on one.

To try market research, search for "Comparable Ct" with the status Closed to see recent
sales, open "1 Comparable Ct" and choose **Find comparables**. Listings on
"Relist Rd" show how cumulative days on market carry across a relisting, and when
they do not.

![Search for homes with three or more bedrooms and a private pool: five matches with photos beside a map, and a note that two more did not answer the pool question](docs/screenshots/search.png)

*The pictures here show the optional
[Las Vegas demo](scripts/las-vegas-demo/README.md), with a private pool field
[loaded by its description](docs/administration.md#listing-fields). Its homes and people
are fictional, its photos are AI-generated and its map locations are illustrative. The
demo you start above has simpler data.*

![Search, filters and the map on a phone](docs/screenshots/phone.png)

## What you can do

### As an agent

- **Enter and maintain listings.** Required fields and formats are validated, only
  permitted status changes are allowed, and every change is recorded.
- **Record when the listing agreement ends,** seen only by the listing agent, their
  responsible broker and managers, and MLS staff. The listing is marked Expired by itself when it does, and the agent is warned
  first. Extend the date to keep it on the market.
- **Close a sale with the buyer's side:** an agent of the MLS, an outside agent, or none.
- **Start with whatever you have.** A new listing is a private draft, saved as you type,
  that you can begin on one device and finish on another, look over, and then publish.
- **Attach photos and documents**, put photos in order, with showing instructions, and choose who may see
  each document.
- **Search** with one box for an address, city, ZIP code or listing number, and any
  filter your MLS offers, in a list, on a map, or both. Listings that left one of your
  questions blank are shown apart, so you can check them.
- **Research the market.** Find comparable sales for a listing, and see days on
  market counted by rules your MLS sets.
- **Keep saved searches and collections**, see what has changed since you last
  looked, and have that emailed to you daily or weekly.
- **Print reports** for yourself or a client, and export a search to a CSV file.
- **Honour the seller's choice of who sees the listing.** Keep the address, or the
  whole listing, off client links, client copies and public sites. Where the MLS
  allows it, file a listing for its own brokerage alone.
- **Share with clients.** Give a client a link to one listing or a collection. Links
  expire, can be revoked, and show only the fields meant for clients.

Details: [agent workflows](docs/agent-workflows.md).

### As a brokerage

- **Answer for your listings.** A responsible broker and managers can work on the
  listings their position covers, in one office or the whole brokerage, and each
  change is recorded as theirs, in that position.
- **Keep listings moving when an agent cannot.** See the listings whose agent has left
  or is suspended, and give them to another of your agents, with a reason.
- **Have an assistant.** An assistant works on one agent's own listings, on that
  agent's behalf, and on nothing else.

### As MLS staff

![Listing page with three photos, details including garage spaces, bathrooms by type and association fees, and the listing agent](docs/screenshots/listing.png)

- **Manage members.** Add a member, change their details and role, and suspend or
  reinstate their access, each with a record of who did it and why.
- **Manage offices and brokerages**, including moving an agent between them, and who
  holds each position in a brokerage.
- **Transfer a listing to another brokerage** on recorded authorization, after seeing
  which brokerage it goes to and what goes with it.
- **Close an office in one sitting:** its people moved or suspended and its listings
  dealt with, all of it or none of it.
- **Decide who may make each status change,** and how assistants are appointed, for
  your MLS.
- **Add listing fields without programming.** An operator can describe a new field in a
  small file and load it while OSMLS runs. There is no screen for this yet.
- **Protect accounts.** See each account's sign-ins, lock down one believed stolen,
  reset a lost second step, and decide who must use two-step sign-in. Members can
  sign in with their face or fingerprint (a passkey), turned on with one tick box.
- **Divide administration between staff.** Seven separate permissions decide what
  each staff account may do.
- **Set when listings expire** for your MLS, by status, and how much warning agents get.
  A change of rule never takes listings already past their dates off the market.
- **Set how market time is counted** for your MLS. Each change is kept as a version.
- **Decide whether listings may be filed for their brokerage alone.** Off as installed.
- **Review compliance flags** on listings, and say which earlier listing a relisting
  continues.
- **Correct any listing**, with a required reason. The change history shows who
  changed each field, the old and new values, and when. The database refuses any
  attempt to edit or delete it.

Details: [administration](docs/administration.md).

### As an operator or integrator

- **Serve a data feed.** A read-only RESO Web API endpoint, using RESO Data
  Dictionary 2.1 field names, for outside systems holding a token you issue. A
  full feed and a narrower public one are provided, each with a log of changes
  that tells a reader when a listing has left it. It is not RESO certified: see
  [Status](#status).
- **Import new listings** from a CSV file, with a preview before anything is
  created. The importer creates new listings only. It cannot migrate an existing
  MLS's historical records.
- **Back up and restore** the database and the uploaded files together, as one
  consistent state, and check the restored copy against what was saved.
- **Take everything out.** One command writes all an MLS put in as CSV files, with its
  photos and documents and a description of every table and column, so that it can be
  read without OSMLS. Passwords and other sign-in secrets are left out.
- **Change who runs it.** A guide to handing an installation over, with or without the
  outgoing operator's help, and what an MLS should hold itself so that it can. It has
  been followed only by those who wrote it.
- **Watch the installation.** Two health checks, a record of every backup and
  scheduled run, an email when something is wrong, and an Operations screen for
  staff. It cannot report that its own machine or database is down; a monitor
  outside the installation is needed for that.
- **See what was measured.** How many listing changes are committed a second, and
  how long each waits, measured on one laptop with the method and limits stated.

Details: [data exchange](docs/data-exchange.md), [operations](docs/operations.md) and
[changing who runs OSMLS](docs/handoff.md).

## Status

OSMLS is a working, self-hosted MLS application, available for local evaluation.
It is **not production-ready**.

- **Validated locally.** The workflows above are covered by automated tests that run
  on each change, in Chromium on Linux, with synthetic data. The search page has also
  been tried by hand in Safari on a Mac and an iPhone. All people, offices and listings
  in the demo are synthetic.
- **Not yet used by a real MLS.** It has had no security review. A hosted
  demonstration runs on Railway with synthetic listings and photos. It runs the current
  version. It has been
  checked for authenticated feed access and persistence across a restart, and one
  outside reader supplying a demonstration broker's website has followed a withheld
  address and withdrawn listings there. A month-long rehearsal with five readers, and a
  walk through the seller's-choice scenarios by hand, are still to be done. It has
  not been validated for production MLS use.
- **Not RESO certified.** Only RESO certifies, and OSMLS has not been submitted.
  RESO's own certification tool has been run against a local instance, with the
  results and limits given in the [data exchange guide](docs/data-exchange.md). A
  local run is not a certification.
- **Not built.** Client accounts and scheduled email to clients, sign-in through
  another organization's sign-in, and migrating an existing MLS's historical records.
- **Not a fair housing compliance check.** OSMLS reminds an agent about common
  wording in remarks that describes who should live in a home. It catches
  plain, common wording and not everything, and it does not decide whether a
  listing complies with the law. An MLS can have an AI service of its own read
  the remarks instead, which catches more and is still not a check. See the
  [administration guide](docs/administration.md#fair-housing-reminders).

[CHARTER.md](CHARTER.md) records the project's purpose, its decisions and scope, and
what is deferred.

## Documentation

| Guide | Covers |
| --- | --- |
| [Installation](docs/installation.md) | Setting up an MLS of your own, HTTPS and email, upgrading, going back, restoring a backup |
| [Agent workflows](docs/agent-workflows.md) | Listings, search and maps, documents, market research, saved work, reports, sharing and alerts |
| [Administration](docs/administration.md) | Members, offices, staff permissions, market-time settings, compliance flags |
| [Data exchange](docs/data-exchange.md) | The RESO Web API feed, file export, importing new listings, and a full export of everything |
| [Operations](docs/operations.md) | Backup and recovery, monitoring, performance measurement |
| [Changing who runs OSMLS, and leaving it](docs/handoff.md) | What an MLS should hold itself, handing over with or without the outgoing operator's help, and leaving with everything |
| [Development](docs/development.md) | Running it for development, tests, how it is built, the data model |
| [Proposals](docs/proposals/README.md) | Ideas that have been thought through and are not being built; none is a commitment |

Each guide states the limits of what it describes, beside the feature they apply to.

## Develop

You need Node.js 22 or later, Docker, and [pnpm](https://pnpm.io/) 10.20.0. Node's own
`corepack enable` gives you that version. An older one may stop with only
`packages field missing or empty`.

```bash
cp .env.example .env
pnpm install
docker compose -f docker-compose.demo.yml up -d db mail   # PostgreSQL on localhost:5433, mail catcher on 1025 (read it at :8025)
pnpm db:migrate
pnpm db:seed
pnpm dev
```

It is one Next.js application in TypeScript with PostgreSQL, and needs no hosted
services. Tests, how it is built, and the data model are in the
[development guide](docs/development.md).

## Creator and maintainer

OSMLS is created and maintained by [Daniel P. Harris](https://danielpharris.com)
([GitHub](https://github.com/DanielPHarris)). Daniel held senior leadership roles at
Las Vegas REALTORS®, including Chief Technology Officer, Chief Innovation Officer,
and Chief Operating Officer, and served in interim CEO leadership; that experience
shapes OSMLS's priorities of practical agent workflows, MLS administration,
interoperability between vendors, and an accountable record of who changed what.

OSMLS is an independent project. It is not affiliated with or endorsed by Las Vegas
REALTORS® or the Real Estate Standards Organization (RESO), and contains none of
RESO's code or files.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[Apache License 2.0](LICENSE). Copyright 2026 Daniel P. Harris.
