"use client";

import Link from "next/link";
import { useContext, useState } from "react";
import type { FormState } from "@/app/actions";
import { roleLabel } from "@/lib/lookups";
import type { ClosingReview } from "@/lib/office-closing";
import { ActionForm } from "./action-form";
import { AgentPicker } from "./agent-picker";
import { FieldError, Message, Refused } from "./messages";

/*
 * Closing an office, by the convention staff already know from other
 * administrative software: tick rows, then say what happens to them. The same
 * way for people and for listings.
 *
 *   1. People.     Tick some or all, or the rest, and move them to an office
 *                  or suspend them. Each row then says what will happen to
 *                  that person and to their listings.
 *   2. Listings.   Only those that need a new agent are listed. Tick some or
 *                  all, or the rest, and give them to an agent: all of one
 *                  agent's to one person, or divided among several.
 *   3. Review.     What will happen, in words and in numbers, and one button
 *                  that does it.
 *
 * Nothing is chosen for staff: every person begins undecided and every such
 * listing unassigned. What is sent is each person's outcome and each listing's
 * recipient by name; the server holds it to what this screen showed and does
 * all of it or none (office-closing.ts).
 */

type Props = {
  review: Pick<ClosingReview, "people" | "offices" | "listings" | "agents"> & { officeKey: string; officeName: string; brokerageKey: string; brokerageName: string };
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
};

const SUSPEND = "suspend";
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const BAR = "sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded border p-3 text-sm";

/** The mark beside something settled. Said in words beside it, so it is not read out. */
const Tick = () => (
  <svg viewBox="0 0 20 20" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m4 10.5 4 4 8-9" />
  </svg>
);

export function CloseOfficeForm({ review, action }: Props) {
  return (
    <ActionForm action={action} className="space-y-6">
      {/* Begun again whenever what it was drawn from changes: choices made about an office that has since changed are not kept. */}
      <Questions key={[review.brokerageKey, ...review.people.map((p) => p.MemberKey), ...review.listings.map((l) => l.ListingKey + l.asOf)].join()} review={review} />
    </ActionForm>
  );
}

function Questions({ review }: Pick<Props, "review">) {
  const { people, offices, listings, agents } = review;
  /** What was decided for each person: an office's key, "suspend", or nothing yet. */
  const [decided, setDecided] = useState<Record<string, string>>({});
  const [ticked, setTicked] = useState<readonly string[]>([]);
  /** Who each listing that needs a new agent was given to, by the listing's key. */
  const [given, setGiven] = useState<Record<string, string>>({});
  const [tickedListings, setTickedListings] = useState<readonly string[]>([]);
  const [recipient, setRecipient] = useState("");
  /** What the last press of "Give to this agent" did, said back until the next one. */
  const [lastGiven, setLastGiven] = useState<{ count: number; to: string } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [asked, setAsked] = useState(false);
  const refused = useContext(Refused)?.errors ?? {};
  const planRefused = [...new Set(Object.entries(refused).filter(([name]) => name !== "reason").map(([, why]) => why))];

  const officeName = (key: string) => offices.find((o) => o.OfficeKey === key)?.OfficeName ?? "";
  const suspended = (key: string) => decided[key] === SUSPEND;
  const goesTo = (key: string) => (decided[key] && decided[key] !== SUSPEND ? decided[key] : "");
  const here = (agentKey: string) => people.some((p) => p.MemberKey === agentKey);
  const agentName = (key: string) => agents.find((a) => a.MemberKey === key)?.name ?? "";
  /** Says what happens to everyone ticked, and unticks them: what was done is then read in their rows. */
  const apply = (outcome: string) => {
    setDecided((now) => ({ ...now, ...Object.fromEntries(ticked.map((key) => [key, outcome])) }));
    setTicked([]);
  };
  const toggle = (set: typeof setTicked) => (key: string, on: boolean) => set((now) => (on ? [...now.filter((k) => k !== key), key] : now.filter((k) => k !== key)));
  const tick = toggle(setTicked);
  const tickListing = toggle(setTickedListings);

  /** A listing needs a new agent when its own cannot work on it: already gone, or suspended here. */
  const needsAgent = (l: (typeof listings)[number]) => !l.agentCanAct || (here(l.agentKey) && suspended(l.agentKey));
  const needing = listings.filter(needsAgent);
  /** Who a listing can go to: an agent of the brokerage who will still be active with it, other than the one it has. */
  const canTake = (agentKey: string, l: (typeof listings)[number]) => agents.some((a) => a.MemberKey === agentKey && a.MemberKey !== l.agentKey && !(a.here && suspended(a.MemberKey)));
  /** Who a listing has been given to, if they can still take it: someone since marked for suspension no longer can. */
  const givenTo = (l: (typeof listings)[number]) => (given[l.ListingKey] && canTake(given[l.ListingKey], l) ? given[l.ListingKey] : "");
  const recipients = agents.filter((a) => !(a.here && suspended(a.MemberKey)));
  /** The agent chosen to take what is ticked, while they still can: one since marked for suspension is no longer chosen. */
  const chosen = recipients.some((a) => a.MemberKey === recipient) ? recipient : "";
  const assign = () => {
    if (!chosen) return;
    const taking = needing.filter((l) => tickedListings.includes(l.ListingKey) && canTake(chosen, l));
    setLastGiven({ count: taking.length, to: chosen });
    setGiven((now) => ({ ...now, ...Object.fromEntries(needing.filter((l) => tickedListings.includes(l.ListingKey) && canTake(chosen, l)).map((l) => [l.ListingKey, chosen])) }));
    setTickedListings([]);
    setRecipient("");
  };

  const undecided = people.filter((p) => !decided[p.MemberKey]);
  const unassigned = needing.filter((l) => !givenTo(l));
  const unresolved = undecided.length + unassigned.length;
  const moving = people.filter((p) => goesTo(p.MemberKey));
  const beingSuspended = people.filter((p) => suspended(p.MemberKey));
  const following = listings.filter((l) => !needsAgent(l) && l.servicedHere && goesTo(l.agentKey)).length;
  const shownTicked = tickedListings.filter((key) => needing.some((l) => l.ListingKey === key));
  const count = (agentKey: string) => listings.filter((l) => l.agentKey === agentKey).length;
  const assignedOf = (agentKey: string) => needing.filter((l) => l.agentKey === agentKey && givenTo(l)).length;

  return (
    <>
      {/* What this screen showed, and what was decided for each person and each listing by name. The closing is held to both. */}
      <input type="hidden" name="shownBrokerage" value={review.brokerageKey} />
      {listings.map((l) => (
        <input key={l.ListingKey} type="hidden" name="shownListings" value={`${l.ListingKey}@${l.asOf}`} />
      ))}
      {people.map((p) => (
        <span key={p.MemberKey}>
          <input type="hidden" name="shownPeople" value={p.MemberKey} />
          <input type="hidden" name={`person.${p.MemberKey}`} value={decided[p.MemberKey] ?? ""} />
        </span>
      ))}
      {needing
        .filter((l) => givenTo(l))
        .map((l) => (
          <input key={l.ListingKey} type="hidden" name={`listing.${l.ListingKey}`} value={givenTo(l)} />
        ))}

      <div hidden={reviewing} className="space-y-6">
        <section className="card space-y-3" aria-labelledby="people-heading" data-testid="closing-people">
          <h2 id="people-heading" className="text-base font-semibold">
            1. Decide what happens to people
          </h2>
          <p className="text-sm" data-testid="closing-counts">
            {many(people.length, "person", "people")} · {many(listings.length, "open listing")} · <strong>{undecided.length} awaiting a decision</strong>
          </p>
          <p className="text-sm text-muted">Tick people, then move them to an office or suspend them. To change a decision, tick them again.</p>
          {/* What can be done to those ticked. It stays in view while the list is scrolled, and says what to do while nobody is ticked. */}
          <div className={`${BAR} ${ticked.length > 0 ? "border-brand bg-slate-50" : "border-line bg-white"}`} role="toolbar" aria-label="What happens to the people ticked" data-testid="closing-actions">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={people.length > 0 && ticked.length === people.length} onChange={(e) => setTicked(e.target.checked ? people.map((p) => p.MemberKey) : [])} />
              Select all
            </label>
            {/* The rest: offered once some have been decided and some have not. Before that it is the same as all. */}
            {undecided.length > 0 && undecided.length < people.length && (
              <button type="button" className="btn-secondary !px-3 !py-1" onClick={() => setTicked(undecided.map((p) => p.MemberKey))}>
                Select the remaining {undecided.length}
              </button>
            )}
            {ticked.length === 0 ? (
              <span className="text-muted">Tick people below to move or suspend them.</span>
            ) : (
              <>
                <strong>{ticked.length} selected</strong>
                {/* Kept together and to the right, on however many lines a narrow screen needs. */}
                <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
                <button type="button" className="text-brand underline" onClick={() => setTicked([])}>
                  Clear selection
                </button>
                {offices.map((o) => (
                  <button key={o.OfficeKey} type="button" className="btn-secondary !px-3 !py-1" onClick={() => apply(o.OfficeKey)}>
                    Move to {o.OfficeName}
                  </button>
                ))}
                <button type="button" className="btn-secondary !px-3 !py-1" onClick={() => apply(SUSPEND)}>
                  Suspend
                </button>
                </span>
              </>
            )}
          </div>
          {offices.length === 0 && (
            <p className="text-xs text-muted">
              {review.brokerageName} has no other active office, so nobody can be moved within it. To move someone to another firm, move them by themself first.
            </p>
          )}
          {!reviewing && <FieldError name="everyone" />}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                  <th className="w-8 py-2" aria-label="Select" />
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3 text-right">Listings</th>
                  <th className="py-2">Planned action</th>
                </tr>
              </thead>
              <tbody>
                {people.map((p) => {
                  const key = p.MemberKey;
                  const n = count(key);
                  const left = n - assignedOf(key);
                  return (
                    <tr key={key} className={`border-b border-line align-top last:border-0 ${ticked.includes(key) ? "bg-slate-50" : ""}`} data-testid="closing-person">
                      <td className="py-2">
                        <input type="checkbox" checked={ticked.includes(key)} onChange={(e) => tick(key, e.target.checked)} aria-label={`Select ${p.name}`} />
                      </td>
                      <td className="py-2 pr-3">
                        <strong>{p.name}</strong> <span className="text-muted">({p.memberId})</span>
                      </td>
                      <td className="py-2 pr-3">{roleLabel(p.role)}</td>
                      <td className="py-2 pr-3 text-right">{n > 0 ? n : "—"}</td>
                      <td className={`py-2 ${decided[key] ? "" : asked ? "text-amber-900" : "text-muted"}`} data-testid="closing-outcome">
                        {suspended(key)
                          ? n > 0
                            ? left === 0
                              ? `Suspend. ${many(n, "listing")} given to ${n === 1 ? "another agent" : "other agents"}, below.`
                              : `Suspend. ${left} of ${many(n, "listing")} still ${left === 1 ? "needs" : "need"} a new agent, below.`
                            : "Suspend."
                          : goesTo(key)
                            ? n > 0
                              ? `Move to ${officeName(goesTo(key))}. ${many(n, "listing")} ${n === 1 ? "moves" : "move"} with them.`
                              : `Move to ${officeName(goesTo(key))}.`
                            : "Undecided"}
                        {!reviewing && <FieldError name={`person.${key}`} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card space-y-3" aria-labelledby="listings-heading" data-testid="closing-listings-to-give">
          <h2 id="listings-heading" className="flex flex-wrap items-center gap-x-3 text-base font-semibold">
            2. Resolve listings
            {needing.length > 0 && unassigned.length === 0 && (
              <span className="inline-flex items-center gap-1 text-sm text-green-800" data-testid="closing-listings-complete">
                <Tick /> Complete
              </span>
            )}
          </h2>
          <p className="text-sm text-muted">
            A listing whose agent is moving goes with them, with nothing else about it changed. Only listings whose agent is suspended, or has already gone, need a new agent.
          </p>
          {needing.length === 0 ? (
            <p className="text-sm" data-testid="closing-none-to-give">
              No listing needs a new agent.
            </p>
          ) : (
            <>
              <p className="text-sm" data-testid="closing-listing-counts">
                {unassigned.length === 0 ? (
                  <strong>{needing.length === 1 ? "The 1 listing has" : `All ${needing.length} listings have`} a new agent chosen.</strong>
                ) : (
                  <>
                    {many(needing.length, "listing needs", "listings need")} a new agent · <strong>{unassigned.length} still to give</strong>
                  </>
                )}
              </p>
              <p className="text-sm text-muted">
                {unassigned.length === 0 ? "Tick listings again to change who takes them." : "Tick listings, then choose who takes them: all to one agent, or some to one and some to another."}
              </p>
              <div className={`${BAR} ${shownTicked.length > 0 ? "border-brand bg-slate-50" : "border-line bg-white"}`} role="toolbar" aria-label="Who takes the listings ticked" data-testid="closing-listing-actions">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={shownTicked.length === needing.length} onChange={(e) => setTickedListings(e.target.checked ? needing.map((l) => l.ListingKey) : [])} />
                  Select all
                </label>
                {unassigned.length > 0 && unassigned.length < needing.length && (
                  <button type="button" className="btn-secondary !px-3 !py-1" onClick={() => setTickedListings(unassigned.map((l) => l.ListingKey))}>
                    Select the remaining {unassigned.length}
                  </button>
                )}
                {shownTicked.length === 0 ? (
                  <span className="text-muted">Tick listings below to give them to an agent.</span>
                ) : (
                  <>
                    <strong>{shownTicked.length} selected</strong>
                    <span className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
                    <button type="button" className="text-brand underline" onClick={() => setTickedListings([])}>
                      Clear selection
                    </button>
                    <AgentPicker
                      className="w-80 max-w-full"
                      label="Agent to give the ticked listings to"
                      placeholder="Give to… type a name, ID or office"
                      agents={recipients.map((a) => ({ key: a.MemberKey, name: a.name, memberId: a.memberId, office: a.here ? `${a.officeName}, moving from this office` : a.officeName }))}
                      value={chosen}
                      onChange={setRecipient}
                    />
                    <button type="button" className="btn-secondary !px-3 !py-1" disabled={!chosen} onClick={assign}>
                      Give to this agent
                    </button>
                    </span>
                  </>
                )}
              </div>
              {/* What the button just did, since the rows it changed may be many and far down. */}
              {lastGiven && lastGiven.count > 0 && recipients.some((a) => a.MemberKey === lastGiven.to) && (
                <Message tone="done" testId="closing-given">
                  {many(lastGiven.count, "listing")} will go to {agentName(lastGiven.to)}. Nothing is saved until you confirm the closure.
                </Message>
              )}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                      <th className="w-8 py-2" aria-label="Select" />
                      <th className="py-2 pr-3">Listing</th>
                      <th className="py-2 pr-3">Address</th>
                      <th className="py-2 pr-3">Agent now</th>
                      <th className="w-6 py-2" aria-hidden="true" />
                      <th className="py-2">New agent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {needing.map((l) => (
                      <tr key={l.ListingKey} className={`border-b border-line align-top last:border-0 ${shownTicked.includes(l.ListingKey) ? "bg-slate-50" : ""}`} data-testid="closing-listing">
                        <td className="py-2">
                          <input type="checkbox" checked={shownTicked.includes(l.ListingKey)} onChange={(e) => tickListing(l.ListingKey, e.target.checked)} aria-label={`Select listing ${l.ListingId}`} />
                        </td>
                        <td className="py-2 pr-3">
                          <Link href={`/listings/${l.ListingKey}`} className="text-brand underline">
                            {l.ListingId}
                          </Link>
                          <span className="block text-xs text-muted">{l.StandardStatus}</span>
                        </td>
                        <td className="py-2 pr-3">{l.UnparsedAddress}</td>
                        <td className={`py-2 pr-3 ${givenTo(l) ? "text-muted" : ""}`}>
                          {l.agentName}
                          <span className="block text-xs text-muted">{here(l.agentKey) && suspended(l.agentKey) ? "Being suspended" : "Cannot work on it"}</span>
                        </td>
                        <td className="py-2 pr-2 text-muted" aria-hidden="true">
                          {givenTo(l) && "→"}
                        </td>
                        <td className={`py-2 ${givenTo(l) ? "font-medium text-green-800" : asked ? "text-amber-900" : "text-muted"}`} data-testid="closing-recipient">
                          <span className="inline-flex items-center gap-1">
                            {givenTo(l) && <Tick />}
                            {givenTo(l) ? agentName(givenTo(l)) : "Not given yet"}
                          </span>
                          {!reviewing && <FieldError name={`listing.${l.ListingKey}`} />}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>

      <section className="card space-y-3" aria-labelledby="summary-heading" data-testid="closing-summary">
        <h2 id="summary-heading" className="text-base font-semibold">
          {reviewing ? `Review: closing ${review.officeName}` : "What will happen"}
        </h2>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          {(
            [
              ["People moving", moving.length],
              ["People suspended", beingSuspended.length],
              ["Listings moving with their agents", following],
              ["Listings given to another agent", needing.length - unassigned.length],
              ["Still to decide", unresolved],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className={`rounded border border-line p-2 ${label === "Still to decide" && n > 0 ? "border-amber-600" : ""}`}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-xl font-semibold" data-testid={`closing-${label.toLowerCase().replaceAll(" ", "-")}`}>
                {n}
              </dd>
            </div>
          ))}
        </dl>

        {!reviewing && (
          <>
            {asked && unresolved > 0 && (
              <Message tone="refused" role="alert" testId="closing-unresolved">
                {undecided.length > 0 && `${many(undecided.length, "person is", "people are")} still undecided: tick them, then move or suspend them. `}
                {unassigned.length > 0 && `${many(unassigned.length, "listing still needs", "listings still need")} a new agent: tick them, then choose who takes them.`}
              </Message>
            )}
            <button
              type="button"
              className="btn ml-auto mt-5 flex w-fit"
              onClick={() => {
                setAsked(true);
                if (unresolved === 0) setReviewing(true);
              }}
            >
              Review closure
            </button>
            <p className="text-right text-xs text-muted">Nothing is saved yet. You will see exactly what will happen, and confirm it, on the next step.</p>
          </>
        )}

        {reviewing && (
          <div className="space-y-4" data-testid="closing-review">
            <p className="text-sm">
              Nothing has been saved. When you confirm, all of this is done together, or none of it: nobody is left in a closed office, and no listing is left without someone able to work on it.
            </p>
            <ul className="space-y-3 text-sm">
              {offices
                .filter((o) => moving.some((p) => goesTo(p.MemberKey) === o.OfficeKey))
                .map((o) => (
                  <li key={o.OfficeKey}>
                    <strong>Move to {o.OfficeName}:</strong> {moving.filter((p) => goesTo(p.MemberKey) === o.OfficeKey).map((p) => p.name).join(", ")}. Their listings move with them.
                  </li>
                ))}
              {beingSuspended.length > 0 && (
                <li>
                  <strong>Suspend:</strong> {beingSuspended.map((p) => p.name).join(", ")}.
                </li>
              )}
              {/* Who gets which listings, by the agent receiving them. */}
              {recipients
                .filter((a) => needing.some((l) => givenTo(l) === a.MemberKey))
                .map((a) => (
                  <li key={a.MemberKey} data-testid="closing-review-given">
                    <strong>Give to {a.name}:</strong>{" "}
                    {needing
                      .filter((l) => givenTo(l) === a.MemberKey)
                      .map((l) => `${l.ListingId} (${l.agentName})`)
                      .join(", ")}
                    .
                  </li>
                ))}
              <li>
                <strong>Then:</strong> positions held for {review.officeName} end, and the office is deactivated. Every listing stays with {review.brokerageName}.
              </li>
            </ul>
            {/* What the server refused about the plan itself is said here, since the rows it belongs to are out of sight. */}
            {planRefused.length > 0 && (
              <Message tone="refused" role="alert">
                {planRefused.join(" ")} Go back to put it right.
              </Message>
            )}
            <label className="label block">
              Reason, recorded on every change
              <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
              <FieldError name="reason" />
            </label>
            <div className="actions mt-5">
              <button type="button" className="btn-secondary" onClick={() => setReviewing(false)}>
                Go back and change
              </button>
              <button className="btn">Confirm office closure</button>
            </div>
          </div>
        )}
      </section>

      {!reviewing && listings.length > 0 && (
        <details className="card text-sm" data-testid="closing-listings">
          <summary className="cursor-pointer font-semibold">All {many(listings.length, "listing")} this closing touches</summary>
          <ul className="mt-3 divide-y divide-line">
            {listings.map((l) => (
              <li key={l.ListingKey} className="py-2">
                <Link href={`/listings/${l.ListingKey}`} className="text-brand underline">
                  {l.ListingId}
                </Link>{" "}
                {l.UnparsedAddress}
                <span className="block text-xs text-muted">
                  {l.StandardStatus} · {l.agentName}
                  {!l.agentCanAct && ", who cannot work on it"}
                  {!l.servicedHere && " · serviced from another office"}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
