# Proposals

This folder keeps ideas for OSMLS that have been thought through but are not being
built. It exists so that the thinking is not lost when priorities change, and so that
someone who was not part of the discussion can pick an idea up later.

**Nothing here is a commitment.** What OSMLS has agreed to deliver is in section 10 of
the [charter](../../CHARTER.md#10-roadmap), and nowhere else. A proposal becomes work
only when the maintainer adds it to that roadmap.

## How to read a status

| Status | Meaning |
| --- | --- |
| Concept | An idea worth keeping. Little or no design yet. |
| Proposed | Requirements and an approach are written down. |
| Feasibility tested | The riskiest assumptions were tried outside OSMLS. Nothing is built in OSMLS. |
| Approved | On the charter's roadmap. |
| Implemented | Delivered; the proposal links to the code and guides. |
| Declined | Considered and turned down, with the reason kept. |

## Index

| Proposal | Area | Status | Depends on |
| --- | --- | --- | --- |
| [Private listing drafts](private-listing-drafts.md) | Listing management | Implemented in part (charter, phase 8) | Nothing |
| [Additional listing fields](additional-listing-fields.md) | Listing management | Implemented in part: garage spaces, stories, bathrooms by type, association fees and a private pool (charter, phase 6) | Nothing |
| [Assisted listing entry](assisted-listing-entry.md) | Listing management, with an outside AI assistant | Feasibility tested | Private listing drafts; more useful with additional fields |
| [Configurable listing fields](configurable-listing-fields.md) | Administration | Proposed | Additional listing fields |
| [Data Dictionary catalog](reso-dictionary-catalog.md) | Administration, standards | Proposed | Configurable listing fields; a licensing question |
| Help preparing standards proposals (below) | Standards | Concept | Nothing |
| Optional property-data enrichment (below) | Integration | Concept | Private listing drafts |
| Suggestions from photos (below) | Listing management, with AI | Concept | Private listing drafts |
| [Concepts](concepts.md): about fifty shorter ideas, grouped | All areas | Concept | Varies |

Some of these touch the charter's deferred list. Assisted listing entry involves an AI
assistant, and section 4 of the charter defers "AI assistants and automated
valuations". Several entries in [concepts](concepts.md) are deferred too, and are marked
there. Until the maintainer changes that, a pull request building one is unlikely to be
accepted. Automated valuations are not proposed anywhere in this folder.

## Ideas without their own document

### Help preparing standards proposals

When an MLS wants to record something the RESO Data Dictionary has no field for, OSMLS
could help it prepare a proposal to RESO instead of inventing a local field.

- Search existing definitions first. If the standard already has the concept and
  OSMLS does not support it, that is a request to OSMLS, not to RESO.
- If no suitable standard exists, help the MLS write up the proposed meaning, example
  values, the business use, why current fields do not fit, and the resource it
  belongs to.
- The MLS reviews and submits it. OSMLS sends nothing to RESO by itself.
- Make no promise about RESO's thresholds, acceptance or timing.

Smallest first step: a documentation page that links RESO's own guidance and gives
that outline. Build anything more only if operators use the page. Review RESO's own
proposal-assistance resources before duplicating them.

### Optional property-data enrichment

An installation could connect a commercial property-data provider so that listing
entry starts with more facts filled in. It needs no AI: an address or parcel number is
looked up, and what comes back is put in the agent's private draft for them to check.

The aim behind it, kept as an idea and not yet part of the charter's philosophy: an agent
should never have to enter information that OSMLS can reliably obtain from an authorized
source, and the agent always controls what is published.

Decisions already made by the maintainer:

- It is optional. Listing entry, including assisted listing entry, must work with no
  paid data service.
- If added, the preferred arrangement is that the organization running the
  installation holds and pays for the account, subject to the provider's licensing.
  Agents are not each required to buy one.

Requirements noted so far: a licensing review covering storage, display and use of the
provider's data; usage limits and visible cost; a graceful fallback when the provider
is unavailable; a small provider interface tested against fixture data, not a general
marketplace of providers. No billing is built and no paid call is made until this is
approved.

Not evaluated: any provider's actual coverage, cost or terms. The feasibility test of
assisted listing entry found that an assistant's own research filled nine fields for
one property with no data service. That is one comparison and not the measure of a provider:
accuracy, consistency, reliability, licensing and the authority of the source may matter
more than how many fields it fills.

### Suggestions from photos

An agent adds the photos first, and an AI service proposes answers from what they show:
a private pool, a kitchen island, a fireplace. Each suggestion shows the photos it came
from. Deferred with the charter's other AI assistants.

- Always a suggestion. Nothing is answered until the agent confirms it, and nothing the
  agent has entered is replaced.
- What photos do not show is unknown, never "no".
- Known ways to be wrong: one bathroom photographed twice, a community pool taken for a
  private one, a virtually staged room.
- Optional, replaceable and paid for by whoever turns it on, like any outside service.

## Adding or changing a proposal

Open an issue first, as [CONTRIBUTING.md](../../CONTRIBUTING.md) asks for anything
larger than a small fix. A proposal should say what problem it solves, what the person
using OSMLS would experience, what is decided and why, what was considered and turned
down, what was tested and how, and what is still open. Say plainly which statements
were checked and which were not, and give the date for anything read from an outside
source, because those go stale.

Keep private information, real listings and real people out of proposals, as
everywhere in this repository.
