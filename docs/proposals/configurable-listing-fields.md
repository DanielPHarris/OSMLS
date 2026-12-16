# Configurable listing fields

**Status: Proposed.** Not on the roadmap. Written 2026-12-13, updated 2026-12-15 after
phases 6 and 7 of the [charter's roadmap](../../CHARTER.md#10-roadmap).

**What exists now:** a descriptive field is data. An operator can load, change or retire
one with a command while OSMLS runs, and entry, validation, history and search use it at
once ([administration guide](../administration.md#listing-fields)). **What this proposal
would add:** screens for staff, permission and a record of who changed what, required
fields, and a choice of where a field appears.

## The problem

Every MLS records a slightly different set of facts and enforces different rules about
them. In OSMLS today an operator can add a descriptive field without programming, but only
with a file and a command. MLS staff cannot, nothing records who did it, and which fields
are required is still decided in code. The charter's product direction says "Local fields
and operating rules configurable where practical"; for listing fields that is only partly
true. An MLS that needs its operator for every local variation gains less from OSMLS.

## What staff would be able to do

For fields OSMLS already supports in code (with the field descriptions in phase 6 of the
[charter's roadmap](../../CHARTER.md#10-roadmap), this can become any standard field of a
kind OSMLS understands):

- Search in ordinary words, for example "HOA dues", and see the matching supported
  fields with their meaning, type, choices and related fields.
- Turn a supported field on or off.
- Choose where it appears on the form and what it is called on screen.
- Choose which property types it applies to.
- Set whether it is required, and simple conditions for that.

What does not change: a field's standard identity and meaning. A local label cannot
make a field mean something else.

Each field shows a state: enabled, or supported but disabled. The wider set of states
(standard but unsupported, proposed, retired) belongs to the
[Data Dictionary catalog](reso-dictionary-catalog.md).

## Decisions already made by the maintainer

- Staff configure supported fields in OSMLS's own screens. They do **not** create
  arbitrary new field definitions there.
- If the dictionary already defines a concept OSMLS does not support, that is a
  request to add support in OSMLS. If no standard exists, OSMLS helps the MLS propose
  one (see the [index](README.md)).
- Operators of an installation can always extend the code themselves. The product
  steers them toward the standard.

## Design notes

- **Follow the existing pattern.** Market-time settings are already changed by staff
  on an admin screen, and each change is kept as a new version with who made it and
  why (`src/lib/settings.ts`). Field configuration should work the same way, with its
  own staff permission and with history.
- **Start from the field descriptions** that
  [additional listing fields](additional-listing-fields.md) calls for. The same
  effective definitions drive the form, server validation, drafts, and anything that
  tells an assistant which fields exist.
- **Turning a field off keeps its data.** Existing values and their history survive.
- **Changing a requirement must not strand old listings.** Say what happens to
  existing listings when a field becomes required, stops applying, or is retired.
- **Conditions are limited to a safe, fixed language.** Staff never supply code to be
  run. RESO has a ratified specification for expressing validation rules
  (RCP-019, read 2026-12-12); it is the first candidate, implemented from the
  published specification and not from RESO's files. RESO's own notes said its full
  interpreter was unfinished, so this is a candidate, not a commitment.
- **Two people editing at once** must not overwrite each other.

## Feeds

Today the feed's contents are a hand-written list in code
(`src/lib/rules/data-exchange.ts`), described there as a distribution policy. Letting
staff add a field to a feed from a screen would change that principle.

Recommended default: the list in code stays the outer limit, and a screen can only
choose among fields that list already allows. Enabling a field for entry never
publishes it.

## Does not need

Any file from RESO. This covers only fields OSMLS already supports in its own code, so
it is not held up by the licensing question in the catalog proposal.

## Open questions

| Question | Recommended default |
| --- | --- |
| May staff add a field to a feed from a screen? | No; the code list stays the limit |
| Which staff permission administers fields? | A new one, not "Manage settings" |
| Is the rule language worth it in a first version? | Start with "required" and "applies to these property types" only |

## When to reconsider building it

When an MLS operator asks for it, or when adding fields by hand is shown to cost more
than this would. With few fields and no MLS using OSMLS, it is a platform
investment without a user.

Added 2026-12-15: published material from MLSs and a vendor shows that changing fields,
choices and required answers without a vendor is ordinary MLS work, and that requirements
change over time and differ by property type. That supports the need. It does not change
the order: describe each field once first, as
[additional listing fields](additional-listing-fields.md) asks, and consider a screen for
staff after that.
