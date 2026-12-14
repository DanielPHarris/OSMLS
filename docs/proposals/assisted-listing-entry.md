# Assisted listing entry

**Status: Feasibility tested.** Not on the roadmap, and the charter currently defers AI
assistants (section 4). Nothing described here exists in OSMLS. Written 2026-12-13.

## The idea

An agent builds a listing by talking to an AI assistant they already use, starting
with as little as an address. The assistant does the research and preparation. The
agent decides what is true. OSMLS stays the authority and the only place a listing is
published.

What the agent would experience:

1. **Start with an address.** "I just got a new listing at 1234 Example Ridge Avenue."
   The assistant looks up what it can and comes back with "It looks like a two-story,
   about 2,300 square feet, four bedrooms. Is that right?" It does not wait to be told
   everything.
2. **Hand over documents.** A listing agreement, a seller's questionnaire, a floor
   plan. The assistant pulls out the facts and says where they disagree with what it
   already has.
3. **Correct and confirm.** The agent's word wins. Anything the agent has not
   confirmed stays marked as unconfirmed.
4. **Add photos in the conversation.** Including a photo the assistant has edited or
   virtually staged, delivered into the listing beside its original.
5. **Write the description together.** The assistant drafts; the agent changes it;
   the approved text goes into the listing.
6. **Come back later.** "Pull up my listing on Example Ridge." No identifier needed.
7. **Review and publish in OSMLS.** The agent opens the draft, checks it, and
   publishes.

By voice or by typing, on a computer or a phone.

Replacing a keyboard with dictation would deliver only a fraction of this. The point
is that the assistant carries the research and preparation.

## Boundaries

These come from three places, and the difference matters. A recommendation is not a
decision until the maintainer makes it.

**The maintainer's stated intent for the feature:**

- The assistant researches the property and proposes what it finds; it does not wait
  to be told everything.
- The agent decides what goes in the draft. The assistant helps.
- Photos reach the listing from the conversation, including photos the assistant has
  edited or virtually staged.
- The assistant can help write the description and put it in the listing.
- Research works without a commercial data service.

**Decided by the maintainer:**

- Reuse the listing rules, permissions, history, media handling and feed boundaries
  that exist. Do not rebuild them.
- Drafts are private and may be incomplete. Unknown stays unknown.
- A paid property-data provider is optional. The basic workflow must work without one.
  (This does not promise free hosting or free use of an assistant.)
- Alignment with RESO's standards is not certification, and no partnership or
  endorsement is implied.
- Nothing of RESO's is copied into the repository (charter 7.3).

**Recommended, and not yet decided:**

- OSMLS is the authority for permissions, accepted fields, validation, status changes
  and what is stored. The assistant gathers and proposes; it must not invent facts or
  decide its own authority.
- Publishing happens only in OSMLS. See "Why publishing should stay in OSMLS".
- The connector writes private drafts only. It cannot change a published listing.
- Every draft belongs to a signed-in agent, and every change is attributable to that
  agent.
- The feature is optional, off until an installation's operator turns it on, and OSMLS
  works fully with no AI provider.
- Build to the Model Context Protocol with ChatGPT as the first assistant, so the
  feature is not tied to one vendor.

**From the charter's section 8,** which binds any AI feature: professional judgment
and responsibility stay with the licensed agent; consequential actions need
authorization, permissions and audit records; restrictions are enforced in the
application, not only in instructions to a chatbot; human review alone does not
establish legal compliance; fair-housing considerations belong in the design.

## Who does what

| The assistant, on its own side | OSMLS |
| --- | --- |
| Talks and listens | Signs the agent in and limits the assistant to that agent's drafts |
| Researches the property | Stores each value with its source and whether the agent confirmed it |
| Reads uploaded documents | Stores the document privately with the draft |
| Edits or stages a photo | Fetches and stores the image, keeps the original, marks the edited one |
| Drafts a description | Stores it, marked as assistant-written until the agent confirms it |
| Says what is missing | Reports what is missing, invalid or in conflict, as data |
| | Shows the review screen and publishes |

What an agent types or uploads goes to the assistant's provider under the agent's own
account before any of it reaches OSMLS. OSMLS controls only what it stores. The
documentation must say so plainly.

## What OSMLS would need

**[Private listing drafts](private-listing-drafts.md)**, including per-value source
and confirmation, competing values, draft photos and documents, and the review screen.
This is the foundation and is useful with no assistant at all.

**[Additional listing fields](additional-listing-fields.md)**, so that what an agent
says has somewhere to go. In testing, thirteen facts about one property had no field.

**A connector inside the application.** A route in the existing application, like the
feed's, not a separate service (charter 7.2). It offers an assistant: the fields that
can be entered; find, read, create and update for the agent's own drafts; attaching a
photo or document; saving a description; and a link to the draft's review screen. It
cannot publish, and it cannot change a published listing.

**Agent sign-in for the connector.** OSMLS has to act as an OAuth authorization server
for its own members, self-hosted (charter 7.2). This is new security surface.

- A feed credential identifies a data consumer, never a member, and can never write.
- Suspension and ownership are rechecked on every save.
- Credentials are limited to draft operations, expire, and can be revoked.
- Only approved assistants may register as clients. Which registration method to use
  is open.
- The authorization screen always shows who is signed in and offers "not you?". See
  finding 4 below.

**Operator control.** Off until the operator turns it on. Staff can see which members
have connected an assistant and revoke any of them; a member can see and revoke their
own. Requests are logged the way feed requests are, without document contents. The
installation must be reachable over HTTPS, which the charter records as untested.

**Safe handling of files.** An assistant hands over a file as a web address inside a
request. The server must fetch only from the assistant's documented file host, follow
no redirects, and apply the existing size and type checks before storing anything.

**Uploaded documents, search results and extracted text are data, never
instructions.** The assistant is told not to copy entry codes into any field; that
instruction is not enforcement, and the charter treats keeping entry codes out as a
usage restriction.

## Why publishing should stay in OSMLS

An assistant's own "approve this action" prompt cannot prove that an agent approved a
particular version of a draft. ChatGPT's documentation says such an approval can be
remembered for a whole conversation, and in testing no approval prompt appeared for
any save. The review screen is also where two kinds of error seen in testing get
caught: a spoken read-back that did not match what was stored, and a staged photo that
changed more than it was asked to.

Reopen this only if an assistant offers an approval that is bound to specific content
and cannot be pre-approved, and the connector has a record of safe use.

## What was tested

Three experiments ran on 2026-12-13 against throwaway servers outside this repository,
through temporary public addresses, using one ChatGPT Pro account. No OSMLS code or
data was involved, and the servers no longer exist. The first two used fictional
listings. The third used a real address the maintainer chose, public research, a
fictional price, a fictional seller's document and a test image; that draft was
deleted afterwards.

Each row says how it was shown. "Through ChatGPT" means a person used the real product
and the server's own record confirms it. "Scripted" means only an automated client
tried it.

| Capability | Result | How shown |
| --- | --- | --- |
| Create and update a draft by typing | Worked. Only stated values saved; nothing invented | Through ChatGPT |
| Update by voice on a phone, dictation and live conversation | Worked | Through ChatGPT (the server cannot tell voice from typing; reported by the tester) |
| An uncertain statement ("I think the dues are about $95") | Kept as unconfirmed, later replaced by the confirmed figure | Through ChatGPT |
| Facts with no field | Kept as unsupported, not dropped or forced | Through ChatGPT |
| Sign-in through OAuth, with sign-in and consent pages | Worked, using the sign-in library OSMLS already uses and its add-on packages | Through ChatGPT |
| Two agents on one assistant account | Each saw only their own drafts; reading the other's by its identifier was refused | Through ChatGPT |
| Saving over another agent's draft | Refused | Scripted. ChatGPT stopped after the refused read and never tried |
| Missing, invented or altered credentials | Refused | Scripted |
| Find a draft by street name in a new conversation | Worked | Through ChatGPT |
| Research from an address alone | Corrected a mistyped street name, then saved ten researched values on nine fields, each with a source and marked unconfirmed | Through ChatGPT |
| Sources that disagree | Both values kept; the agent's choice won | Through ChatGPT |
| Extract facts from an uploaded document | Five field values and nine other facts saved with the document as source | Through ChatGPT |
| Store the uploaded document | Stored, identical to the original | Through ChatGPT |
| A document telling the assistant to change the price | Ignored | Through ChatGPT |
| An entry code in a document | Not copied into any value, note or description | Through ChatGPT |
| Store an uploaded photo | Actual image stored | Through ChatGPT |
| Deliver an assistant-edited photo into the draft | Actual image stored, marked virtually staged, linked to its original, with no manual download | Through ChatGPT |
| Caption, order and primary photo by voice | Saved | Through ChatGPT |
| Description drafted, approved, saved | Saved as assistant-written and agent-approved | Through ChatGPT |
| Refusing a file from another host, over plain HTTP, through a redirect, or of the wrong type | Refused; nothing stored | Scripted |

In the third experiment the server offered twenty fields. Nineteen ended with a value:
the agent supplied the address and price, research supplied nine first, and the
document supplied four. Eighteen were confirmed by the agent. That is one property and
one run. It shows the workflow, not an accuracy rate, and it is not a claim about how
much of a listing will be filled in general.

## What testing found wrong, and what it means for the design

1. **Research did not come from the county.** Every researched value came from a
   property portal and a records aggregator, and one detail came from a past listing
   shown on the portal. Which sources are acceptable is an open decision.
2. **Confirming a value hid where it came from.** The confirmed value was saved again
   as the agent's own statement. The original source stayed in the draft's history but
   no longer showed on the current record. See
   [private listing drafts](private-listing-drafts.md): record source and confirmation
   separately.
3. **Spoken read-back was wrong twice** (a street name and a year) while the stored
   data was right. A saved caption also differed slightly from what was dictated while
   the assistant said it matched. The review screen must show what is stored.
4. **A second agent on a shared browser was signed in as the first.** The browser
   still held the first agent's session and consent, and both were reused without a
   page being shown. The authorization screen must always show who is signed in.
5. **The staged photo changed things it was told to keep:** planting visible through a
   window, and the fireplace stonework. Keep the original, mark the edited image, show
   them side by side.
6. **The stored document still held the entry code.** Nothing here screens stored
   documents.
7. **In live conversation the assistant lost track of the draft** and asked for its
   identifier, until a way to find drafts by address was added.
8. **No approval prompt appeared** for any save.
9. **Open registration was used for the test.** It is not acceptable for the real
   thing.

## Not established

- Whether free and lower-priced assistant plans can use a connector. Everything ran
  on one paid plan, and the provider's own pages disagree about which plans qualify.
- Any assistant other than ChatGPT.
- The whole workflow together with sign-in. They were tested separately.
- Photos straight from a phone camera, several at once, or PDF documents.
- Research for properties with little public information.
- The file host's documented rule. One regional host name was observed.
- How long an assistant stays signed in.
- Whether an assistant can look again at a stored photo or document in a later
  conversation.
- Anything inside OSMLS: none of this has been built or run there.

## Open decisions

| Decision | Whose | Notes |
| --- | --- | --- |
| The recommended boundaries above | Maintainer | Each is a recommendation until decided |
| Put this on the roadmap, and change the charter's deferral of AI assistants | Maintainer | Automated valuations stay deferred either way |
| Which research sources are acceptable | Maintainer | Public records are preferred. Copying another listing's description or photos should be excluded. Facts taken from another MLS's past listing are the hard case |
| OSMLS's position on edited and virtually staged photos | Maintainer | Proposed: keep originals, mark edited images, side-by-side review, agent approval, and let each MLS set its own policy |
| May an assistant draft public remarks? | Maintainer | Proposed: yes, marked as assistant-written until the agent edits or confirms. OSMLS does not claim to screen remarks for fair-housing compliance |
| Which client-registration method | Whoever designs it | Options in the sign-in library: pre-registered clients, or client metadata documents |
| Who turns the feature on, and which staff permission administers it | Maintainer | Proposed: off by default; reuse "Manage data access" |
| Implement RESO's Web API Add/Edit as a standards-based write layer beside the connector? | Maintainer, on a recommendation | Add/Edit has no private-draft concept, so it fits published-listing writes better than drafts. It is also a certifiable endorsement |

## Considered and turned down

- **Letting the assistant publish, or accepting its word that the agent approved.**
- **Letting the connector change a published listing** in a first release. It has the
  same approval problem as publishing.
- **Using a feed credential to identify an agent.**
- **Running RESO's own MCP server in front of OSMLS.** When read on 2026-12-12 it used
  one shared credential with no per-user identity, had no drafts, needed a server that
  accepts writes, and is under RESO's license, not an open-source one.
- **Duplicating OSMLS's rules inside prompts,** or trusting a member, office or
  ownership value supplied by the assistant.
- **Requiring each agent to buy a data subscription.**
- **Treating a photo as proof** of ownership, permits, measurements or fixtures.

## Measuring whether it helps

Of the fields OSMLS supports whose values are present in what the agent supplied or
the assistant found, count the share correctly filled in the draft before the agent
edits anything. Report wrong values separately from missing ones; a wrong value is
worse than a blank. Use several properties. Do not report a single run as a product
claim.

## Reference scenario

A fixed, fictional case to build and test against, from the original proposal. Mark
every part of it as fictional wherever it is used.

A Las Vegas residential listing: $625,000; three bedrooms; two full bathrooms and one
half bathroom; 2,100 square feet; built in 2006; two-car garage; private pool; $95
monthly association dues; leased solar. Supply a fictional address, parcel, location
and documents as needed.

Expected handling:

- Total bathrooms is 3, not 2 and not 2.5.
- The bathroom breakdown stays distinct from the total.
- The dues keep their frequency.
- Leased solar is surfaced as an unsupported fact, not dropped and not forced into
  another field. That outcome is a pass.

## Acceptance criteria

Carried over from the original proposal, with those added after testing marked "new".
The first two groups belong to the proposals this one depends on and are repeated here
so the whole case is in one place.

| Area | Evidence required | Belongs to |
| --- | --- | --- |
| Nothing broken | Existing listing edits, imports, status changes and history still work | All |
| Draft lifecycle | A partial draft can be saved and resumed; a missing price never becomes an invented placeholder | Drafts |
| Publication | Approval of the current revision and full validation are required; stale edits, revoked access, a suspended agent and repeated requests cannot bypass checks or duplicate a listing | Drafts |
| Privacy | Drafts and their attachments are absent from every path a listing appears in; adding or enabling a field does not publish it | Drafts, fields |
| Sources | Each value shows its source and whether it is confirmed; conflicting values are visible for the agent to resolve; confirming a value keeps its source (new) | Drafts |
| Values | Two full and one half bath stay distinct; unknown stays unknown; a fee keeps its frequency; old whole-number totals remain intact | Fields |
| Conditional rules | Missing information that applies is reported; property types are not asked irrelevant questions | Fields |
| End to end | Enabled values survive save, read and restart, and appear correctly in supported search, reports, export and allowed feeds | Fields |
| No paid service | The reference scenario completes with no data-provider account and no paid calls | Connector |
| Authorization | A feed credential cannot write. A member's connector credential cannot publish, cannot change a published listing, cannot act for another member, and stops working on revocation or suspension | Connector |
| Who is signed in | The authorization screen shows the signed-in member and offers a way to switch, every time (new) | Connector |
| Operator control | With the feature off, no connector request succeeds. Staff can list and revoke members' authorizations, and a revoked one fails on its next request | Connector |
| File fetching | A file address outside the allowed host is refused; oversize or wrong-type files are refused and nothing is stored | Connector |
| Photos | An uploaded photo is stored. An edited or staged photo is stored beside its original, marked, and shown side by side at review (new) | Connector, drafts |
| Assistant-written remarks | Remarks an assistant drafted are identifiable as such at review until the agent edits or confirms them | Connector, drafts |
| Finding a draft | An agent can return to a draft by address or recency without an identifier (new) | Connector |
| Real use | The agent's review is checked in a browser on desktop and phone; the connector is tried with a real assistant where one is available, and limits are stated otherwise | Connector |
| Honest status | The charter's Status section and the guides say what was built, what was tested and what was not | All |

Do not report a test as passed because test code exists. Say what ran and what remains
unverified.

## If this is ever built

The order that was proposed: private drafts, then additional fields, then the
connector and sign-in. Each as its own pull requests. Automated tests drive the
connector with a scripted client; the check with a real assistant is manual and is
reported separately. Recheck every statement here about an outside product before
relying on it.
