# Data Dictionary catalog

**Status: Proposed, and blocked on a licensing question.** Not on the roadmap. Written
2026-12-13. The outside facts below were read on 2026-12-12 by the author of the
original proposal and have not been rechecked.

## The idea

OSMLS supports a small part of the RESO Data Dictionary, chosen by hand. A catalog
would let an installation see the whole dictionary: which fields OSMLS supports, which
are standard but not yet supported, and what changed in a new edition. It builds on
[configurable listing fields](configurable-listing-fields.md).

It is the expensive part of the configurable-fields idea. It needs a reason: an
operator who wants more fields than OSMLS supports.

## What staff would see

A searchable list of dictionary fields, each in one state:

- Enabled.
- Supported but disabled.
- Standard but not supported by OSMLS.
- Proposed or draft standard.
- Retired or deprecated.

Not every entry is usable. A draft proposal is never shown as an approved standard.

## The fixed constraint

The charter's rule 7.3 stands: RESO's code and metadata file are not copied into this
repository, and OSMLS is not built on RESO's reference server. The maintainer
confirmed this on 2026-12-12 and it is not up for reconsideration here.

So the catalog is fetched by each installation from RESO's published location and kept
by that installation. It is never committed to the repository or shipped with OSMLS.
Listing entry never depends on the catalog being present, because supported fields are
defined in OSMLS's own code.

## How RESO publishes the dictionary

As found on 2026-12-12:

- No hosted service for looking up dictionary definitions was found. RESO's dictionary
  website is a static site.
- RESO publishes versioned reference files in a public GitHub repository,
  `RESOStandards/transport`, under `references/dd/`: a JSON file per edition, OData
  metadata files, the reference spreadsheets, and a change log. Editions 1.7, 2.0 and
  2.1 were present.
- RESO's own dictionary website is generated from those files, which makes them the
  authoritative source in practice. They are not a documented service contract, and
  the main branch can change, so an installation should pin a specific revision and
  validate what it fetches.
- The repository's license file says that downloading the files means agreeing to
  RESO's End-User License Agreement. As read, that agreement allows the standard to be
  incorporated into the user's own products and services, restricts distributing the
  unaltered standard as a standalone product, grants no trademark rights, and says
  nothing about automated downloading. This is a reading, not legal advice.
- Because each operator would be the one downloading, the operator should see and
  accept RESO's agreement in OSMLS before the first fetch.
- A RESO proposal titled "Model and Field Resources" was seen by title only. It may
  standardize serving dictionary metadata through the Web API and should be read
  before designing anything.

## The licensing question

Is it acceptable, under RESO's agreement, for an installation to fetch and keep those
files and use them this way? That is for the maintainer to judge, with advice if
wanted. Asking RESO to confirm is optional and would be outreach, which nobody has
been authorized to do.

## Updates

Decided by the maintainer: detect new dictionary editions automatically where
practical, but never automatically activate a new field, change existing values, or
impose a new required field.

- Fetch an update into a holding area. Check its source, format and edition, then work
  out what was added, changed, deprecated or removed.
- Keep the installation's configuration pinned until an authorized person activates a
  change. No silent renames, type changes, new requirements, wider feeds or
  conversions of data.
- A simple addition may become available to enable without a code change, if the
  existing engine fully supports it. New resources, relationships or complex rules
  need development.
- Record every attempt, the last successful check, the edition in use and each
  activation. Keep the last good catalog when an update is bad or unavailable.
- Plan rolling back the catalog and configuration separately from rolling back data.
  Keep new values; do not drop them to undo a release.
- A first version could fetch once at setup and offer a manual "check for updates".

## Storage

With many more fields, of more kinds, the question of how values are stored becomes
real: typed columns, validated JSON, or both. Evaluate indexing, constraints,
migrations, reading old records and query speed before choosing. The reserved
`OsmlsLocalFields` column is a candidate to be judged on its merits, not chosen
because it exists.

Tried on 2026-12-15 in a throwaway database; the result and its limits are in phase 6 of
the [charter's roadmap](../../CHARTER.md#10-roadmap). It supports both: ordinary columns
for the fields an MLS cannot run without, and described values for the rest.

## Considered and turned down

- Shipping a snapshot of the dictionary with OSMLS, or committing one to the
  repository.
- Generating database changes automatically from a remote description.
- Treating the dictionary website as something to scrape permanently.
- A general migration engine or a second package manager for catalog updates.
- Showing every dictionary entry as ready to use.

## Notes on editions

The charter records that RESO certifies on edition 2.1 and that 2.2 was approved for
the end of 2026. A 3.0 draft was also linked from RESO's newsletter. An installation
should pin the edition it supports and take release status from RESO's announcements.

## When to reconsider building it

When the licensing question is settled **and** an operator wants more fields than
OSMLS supports. Either one alone is not enough.
