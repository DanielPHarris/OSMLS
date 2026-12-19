# Additional listing fields

**Status: Implemented in part.** Written 2026-12-13. Phase 6 of the
[charter's roadmap](../../CHARTER.md#10-roadmap) delivered the first fields below except
heating and cooling, and number of stories from the other candidates. How they work is in
the [administration guide](../administration.md#listing-fields). The rest is still a
proposal and not on the roadmap. Where this page and the charter differ, the charter is
what was built.

## The problem

OSMLS records about thirty facts about a property. Agents routinely state more than
that: how the bathrooms break down, association dues, garage, pool, heating and
cooling. Today those have nowhere to go.

## First fields

Add in this order, proving the first group end to end before the rest.

1. Bathroom breakdown, and association fee with its frequency.
2. Garage, private pool, heating, cooling. Evaluate each before adding.

Candidate Data Dictionary names. These were read from RESO's published 2.1 reference
on 2026-12-12 by the author of the original proposal and have not been rechecked.

| Field | Kind | Note |
| --- | --- | --- |
| `BathroomsFull`, `BathroomsHalf` | Number | The dictionary types bathroom counts as decimals; OSMLS stores its total as a whole number. Decide the stored type. |
| `AssociationFee` | Number | |
| `AssociationFeeFrequency` | One choice from 11 | Includes monthly, quarterly and annually. |
| `GarageSpaces`, `GarageYN` | Number, yes/no | |
| `PoolPrivateYN` | Yes/no | |
| `Heating` | Several choices from 48 | Long list. Decide which to offer. |
| `Cooling` | Several choices from 30 | Long list. Decide which to offer. |

Follow the existing practice in [CONTRIBUTING.md](../../CONTRIBUTING.md): name fields
and choices after the dictionary, typed into OSMLS's own code. Do not copy RESO's
files, and write OSMLS's own short descriptions or link to RESO's pages.

## Other candidates

Added 2026-12-15, after reading three MLSs' published residential entry forms and field
lists: one small, one large and one very large. All three had these, and OSMLS has none.
They are not yet designed, and the comparison has not been rechecked.

- Expiration date: implemented in phase 10 of the charter, kept apart from the listing because it is confidential
- Remarks for members only, never shown to clients or served in a public feed
- Co-listing agent
- Where the living area figure came from
- Number of stories
- Choices to keep a listing, or only its address, off public sites

The small MLS's form was as detailed as the others. A small MLS does not necessarily need
few fields.

## Different property types

**Settled by phase 6:** each described field says which property types it is asked of,
land is not asked for bedrooms or bathrooms, and an unanswered question stays different
from "no". What follows is the problem as it was.

The entry form and its rules are the same for all nine property types. Bedrooms and
bathrooms are required whole numbers, even for land, and there is no way to record "does
not apply" or "not known". Each field should say which property
types it applies to and where it is required, and an unanswered question should stay
different from "no".

## Rules

- **Do not derive a breakdown from an old total.** Existing listings keep their total
  and gain no invented full and half counts.
- **A total and a breakdown must agree for new entries.** The dictionary treats the
  total as a simple count of bathrooms, so two full and one half is three. Apply the
  check only where a breakdown is given. How to enforce it is open.
- **Three-quarter baths exist.** The feasibility test of assisted listing entry met a
  property with two full baths and one three-quarter bath, and had no field for it.
  Decide whether to support the dictionary's fuller set of bathroom fields.
- **A fee keeps its frequency.** Neither is meaningful alone.
- **Solar ownership is out of scope here.** In the dictionary it belongs to a separate
  resource for a property's power systems, which OSMLS does not have, and "leased" was
  not among its approved choices when last read. An agent's "leased solar" is kept as
  an unsupported fact until both change.

## How a field is added

**Replaced on 2026-12-15 by the approach in phase 6 of the
[charter's roadmap](../../CHARTER.md#10-roadmap):** new descriptive fields are described
as data and kept together, because a column and a migration for each field would stand in
the way of [configurable listing fields](configurable-listing-fields.md). The first
version of this section is kept below for its reasoning.

The same way every existing field is: a typed database column added by a migration,
with its constraints; a validation rule; an entry in the list of fields whose changes
are recorded (`TRACKED_FIELDS` in `src/lib/listings.ts`); and, separately and on
purpose, an entry in the feed's allowlist if it is to be served.

Turned down for these fields: storing them in the reserved `OsmlsLocalFields` JSON
column merely because it exists. Typed columns are how fields get constraints,
history, search and feed control.

One description of every field a person can enter should drive the form, the server's
validation, draft validation, and whatever tells an assistant which fields exist:
name, type, unit, permitted choices and the property types it applies to. Whether that
is derived from the existing validation rules or the rules are built from a small list
is an ordinary design choice. Do not create a second validation system beside the
first. This description is also the starting point for
[configurable listing fields](configurable-listing-fields.md).

## Behaviour to preserve

- Server enforcement is what counts; the browser's checks are a convenience.
- Adding a field does not publish it. Serving it in a feed is a separate, explicit
  change. Recommended default: none of the new fields in any feed at first.
- A field counts as supported only when storage, entry, validation, reading, history,
  and its stated search and export behaviour all work.
- Old listings stay editable. A field required for new listings must not make an old
  listing impossible to save.
- Say for each field whether file import, file export, reports and client shares carry
  it. An existing import file must still load.

## Open questions

| Question | Recommended default |
| --- | --- |
| Whole numbers or decimals for bathroom counts? | Undecided |
| Which heating and cooling choices to offer? | Undecided |
| Which feeds carry the new fields? | None at first; add field by field |
| Half, three-quarter and quarter baths, or only full and half? | Undecided |

## When adding fields by hand stops being reasonable

Each field costs a migration, a rule, a history entry and tests. Fields with long
choice lists are where that first becomes expensive. Report the cost of the first
group honestly; it is the evidence for or against building
[configurable listing fields](configurable-listing-fields.md).
