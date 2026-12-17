# Private listing drafts

**Status: Implemented in part.** The core of it is phase 8 of the
[charter's roadmap](../../CHARTER.md#10-roadmap), approved 2026-12-16 and built, and the
charter says what that phase delivers. See the
[guide](../agent-workflows.md#private-drafts) and `src/lib/drafts.ts`. Written 2026-12-13 from a proposal reviewed against the
repository at commit `78a66a8`.

**Kept here for later, and not part of phase 8:** the source of each value and whether it
is confirmed, competing values, unsupported facts, draft documents, edited and staged
photos, and deleting old drafts automatically (below). Phase 8 stores drafts so that
these can be added without rebuilding them.

**Changed since this was written:**

- The entry form no longer turns a blank bedroom or bathroom count into zero.
- Descriptive fields are data (phase 6), so a draft keeps answers by field name and a
  field added later works in drafts with no change to how they are stored.
- Saving does not refuse a value of the wrong type. It is kept as typed and marked, and
  only publishing is refused.

## The problem

A listing in OSMLS must be complete the moment it is created. A new listing starts as
Coming Soon or Active (`src/lib/rules/status.ts`), and both are visible to other
members. An agent cannot save half a listing, come back tomorrow, and publish when it
is ready.

Drafts are useful by themselves in the ordinary web form. They are also what
[assisted listing entry](assisted-listing-entry.md) writes to.

## What the agent would experience

- Start a listing and save it with whatever is known so far.
- Come back to it in a later session and carry on.
- See what is missing, invalid or in conflict before publishing.
- Review the whole draft and publish it deliberately, choosing Coming Soon or Active.

Nobody else sees a draft, and it appears nowhere a listing appears.

## Requirements

**Unknown stays unknown.** A missing value is stored as missing, never as zero, "no"
or a placeholder. The listing form's rules cannot be reused as they are: bedrooms and
bathrooms use number coercion (`src/lib/listing-input.ts`), which is reported to turn
a blank into zero. Recheck that before relying on it either way. A missing price never
becomes an invented one.

**Validation in two stages.** Saving a draft checks types and permitted choices and
allows missing values. Publishing runs the full rules an ordinary new listing passes.

**Structured feedback.** Missing, invalid and conflicting values are returned as data,
not as a sentence, so a screen or an assistant can act on them.

**Revisions.** Each save advances a revision number, and a save must name the revision
it is changing, so two sessions cannot silently overwrite each other.

**Unsupported facts are kept.** A fact OSMLS has no field for is held on the draft as
an explicit "unsupported" entry and shown to the agent. It is never forced into
another field or dropped. Entries are added and removed one at a time.

**Source and confirmation are recorded separately for each value.** Kept for each
value: the kind of source (the agent, a document, a public record, another public
source, an assistant's inference); a reference to it, such as a web address or the
name of the document; when it was retrieved or extracted, where that is known; and,
separately, whether the agent has confirmed it. This is not the same record as the
change history, which says who changed a value and when.

Confirming a value must not replace its source. The feasibility test of assisted
listing entry showed what happens otherwise: when the agent confirmed a researched
value, it was saved again as the agent's own statement, so the draft's current record
showed the agent as the source and the original source could be found only in the
draft's history. Unsupported entries need the same facts as fields, not prose.

**Competing values are kept until the agent decides.** If two sources disagree, both
are held and reported as a conflict. The agent's decision wins, and a later
unconfirmed finding does not displace it.

## Where a draft is stored

Proposed default: a separate draft table, not a listing row.

- The `Property` table requires status, type, price, contract date, address, bedroom
  and bathroom totals, agent and office. A partial record cannot meet those rules
  without loosening constraints every reader relies on.
- Search, comparables, saved work, reports, shares, exports, compliance and the feeds
  all read listings. A separate table is private by construction, instead of by a
  filter that every reader must remember. (Alerts were not traced when this was
  written.)
- The import feature already stages listing content before creation
  (`OsmlsImportRow`), and creates each source listing once. That is a working
  precedent for both staging and create-once.

Overturn this only with evidence that a separate table costs more than it saves.

Turned down: relabelling Coming Soon as a private state. Not used: a listing status
for drafts. The Data Dictionary does have a status for a listing that is not yet
complete, and that would be the one to use if drafts were ever exposed through a
standards-based interface. A draft that is not a listing row needs no status.

## Access

Least access until a policy is written: the agent who started the draft, and nobody
else. The owner comes from the signed-in identity, never from submitted data.

Drafts and their attachments must stay out of search, comparables, client shares,
reports, exports, both feeds and import previews. Test each path.

## Publishing

- Happens in OSMLS, on a review screen, under the agent's own session.
- Rechecks the agent's authorization and suspension at that moment.
- Requires approval of the exact revision being published. A change after approval
  cancels it.
- Creates the listing through the existing shared creation path
  (`createListing` in `src/lib/listings.ts`), with history, and records that it came
  from a draft.
- Cannot create two listings from one draft if the request is repeated or times out.
- Market time starts at publication. A draft's age never counts.

## The review screen

This is where mistakes are caught, so it carries more than a summary:

- Every value with its source and whether it is confirmed.
- Conflicts and unconfirmed values called out, not buried.
- The saved text exactly as stored. An assistant's spoken read-back was wrong twice in
  testing while the stored data was right.
- Photos, with edited or virtually staged images marked and shown beside their
  originals.
- A description written by an assistant marked as such until the agent edits or
  confirms it.

## Photos and documents

Photos and documents belong to a listing today, so draft attachments need their own
handling until publication.

- The same size limits and file-type checks as listing photos and documents.
- An edited or virtually staged photo is stored as a new photo linked to its original.
  The original is kept. The edited one carries a mark that survives publication.
- Caption, order and the primary photo can be set on the draft.
- A source document can contain things that must not be published, such as an entry
  code. Decide what may be stored and who may open it before building this.
- Stored files and new tables are covered by backup, restore, the migration test and
  monitoring. Cleanup of abandoned drafts runs as a recorded scheduled job.

## Open questions

| Question | Whose | Recommended default |
| --- | --- | --- |
| May staff, or anyone but the originating agent, read or edit a draft? | Maintainer | Decided for phase 8: nobody. Reconsider with broker access |
| How long is an idle draft kept? | Maintainer | Decided 2026-12-16: until its agent deletes it. See below for later |
| After publication, does the listing keep per-value sources, or only a link to its draft? | Whoever designs it | A link to the draft, so there is one store |
| How are sensitive source documents handled? | Maintainer | Undecided |

## Deleting old drafts, if an MLS asks for it

Left out of phase 8 on purpose: it is the one part that would destroy an agent's work,
and there are no abandoned drafts yet. If it is built, it is the MLS's policy and not a
rule of OSMLS:

- 180 days without a change as the default, counted from the last change and not from
  when the draft was started. An MLS can shorten it, lengthen it or turn it off.
- The agent is warned 30 days and 7 days before. Changing the draft, or choosing to keep
  it, starts the count again.
- Shortening the period deletes nothing at once. No draft goes until its agent has had at
  least 30 days' warning.

## Evidence it works

Nothing beyond phase 8's own tests is built. Acceptance would need at least: a partial draft saved and resumed; a
missing price never replaced by a placeholder; stale edits, a suspended agent and a
repeated request each unable to publish or duplicate; and drafts absent from every
path listed under Access. Privacy and retries can be shown through the web form or a
test harness, with no assistant involved.
