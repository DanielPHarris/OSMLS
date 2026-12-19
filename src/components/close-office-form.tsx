"use client";

import Link from "next/link";
import { useContext, useState } from "react";
import type { FormState } from "@/app/actions";
import { roleLabel } from "@/lib/lookups";
import type { ClosingReview } from "@/lib/office-closing";
import { ActionForm } from "./action-form";
import { FieldError, Message, Refused } from "./messages";

/*
 * Closing an office, by the convention staff already know from other
 * administrative software: tick people, then say what happens to them.
 *
 *   1. People.     Tick some or all, or those still undecided, and move them
 *                  to an office or suspend them. Each row then says what will
 *                  happen to that person and to their listings.
 *   2. Listings.   Only those that need a new agent are asked about: each
 *                  such agent's go to one agent staff choose.
 *   3. Review.     What will happen, in words and in numbers, and one button
 *                  that does it.
 *
 * Nothing is chosen for staff: everyone begins undecided. It works the same
 * whether all go to one office or are spread among several. What is sent is
 * each person's outcome by name; the server holds it to what this screen
 * showed and does all of it or none (office-closing.ts).
 */

type Props = {
  review: Pick<ClosingReview, "people" | "offices" | "listings" | "agents"> & { officeKey: string; officeName: string; brokerageKey: string; brokerageName: string };
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
};

const SUSPEND = "suspend";
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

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
  const [takers, setTakers] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState(false);
  const [asked, setAsked] = useState(false);
  const refused = useContext(Refused)?.errors ?? {};
  const planRefused = [...new Set(Object.entries(refused).filter(([name]) => name !== "reason").map(([, why]) => why))];

  const officeName = (key: string) => offices.find((o) => o.OfficeKey === key)?.OfficeName ?? "";
  const suspended = (key: string) => decided[key] === SUSPEND;
  const goesTo = (key: string) => (decided[key] && decided[key] !== SUSPEND ? decided[key] : "");
  const count = (agentKey: string) => listings.filter((l) => l.agentKey === agentKey).length;
  /** Says what happens to everyone ticked, and unticks them: what was done is then read in their rows. */
  const apply = (outcome: string) => {
    setDecided((now) => ({ ...now, ...Object.fromEntries(ticked.map((key) => [key, outcome])) }));
    setTicked([]);
  };
  const tick = (key: string, on: boolean) => setTicked((now) => (on ? [...now.filter((k) => k !== key), key] : now.filter((k) => k !== key)));

  // Agents whose listings need someone else whatever is chosen: they cannot work on them now.
  const gone = [...new Map(listings.filter((l) => !l.agentCanAct).map((l) => [l.agentKey, l.agentName])).entries()];
  /** Whose listings must be given to another agent: those already unable to work on them, and those suspended here. */
  const needsTaker = (agentKey: string) => count(agentKey) > 0 && (gone.some(([k]) => k === agentKey) || (people.some((p) => p.MemberKey === agentKey) && suspended(agentKey)));
  /** Who can take listings: an agent of the brokerage who will still be active with it. */
  const takersFor = (agentKey: string) => agents.filter((a) => a.MemberKey !== agentKey && !(a.here && suspended(a.MemberKey)));
  const taker = (agentKey: string) => (takersFor(agentKey).some((a) => a.MemberKey === takers[agentKey]) ? takers[agentKey] : "");
  const agentName = (key: string) => agents.find((a) => a.MemberKey === key)?.name ?? "";
  /** Everyone whose listings need a new agent, with their name: first those already gone, then those suspended here. */
  const needing: [string, string][] = [...gone, ...people.filter((p) => !gone.some(([k]) => k === p.MemberKey)).map((p): [string, string] => [p.MemberKey, p.name])].filter(([k]) => needsTaker(k));

  const undecided = people.filter((p) => !decided[p.MemberKey]);
  const withoutTaker = needing.filter(([k]) => !taker(k));
  const unresolved = undecided.length + withoutTaker.length;
  const moving = people.filter((p) => goesTo(p.MemberKey));
  const beingSuspended = people.filter((p) => suspended(p.MemberKey));
  const following = listings.filter((l) => l.agentCanAct && !needsTaker(l.agentKey) && l.servicedHere && goesTo(l.agentKey)).length;
  const given = listings.filter((l) => needsTaker(l.agentKey)).length;
  const allTicked = people.length > 0 && ticked.length === people.length;

  const takerChoice = (agentKey: string, name: string) => (
    <label className="label" key={agentKey}>
      {name}&rsquo;s {many(count(agentKey), "listing")} {count(agentKey) === 1 ? "goes" : "go"} to
      <select
        value={taker(agentKey)}
        onChange={(e) => setTakers((now) => ({ ...now, [agentKey]: e.target.value }))}
        className={`field ${asked && !taker(agentKey) ? "!border-red-600" : ""}`}
        aria-label={`Who takes over ${name}'s listings`}
      >
        <option value="">Choose an agent</option>
        {takersFor(agentKey).map((a) => (
          <option key={a.MemberKey} value={a.MemberKey}>
            {a.name} ({a.memberId}), {a.here ? "moving from this office" : a.officeName}
          </option>
        ))}
      </select>
      {!reviewing && <FieldError name={`listings.${agentKey}`} />}
    </label>
  );

  return (
    <>
      {/* What this screen showed, and what was decided for each person by name. The closing is held to both. */}
      <input type="hidden" name="shownBrokerage" value={review.brokerageKey} />
      {listings.map((l) => (
        <input key={l.ListingKey} type="hidden" name="shownListings" value={`${l.ListingKey}@${l.asOf}`} />
      ))}
      {people.map((p) => (
        <span key={p.MemberKey}>
          <input type="hidden" name="shownPeople" value={p.MemberKey} />
          <input type="hidden" name={`person.${p.MemberKey}`} value={suspended(p.MemberKey) ? SUSPEND : goesTo(p.MemberKey)} />
        </span>
      ))}
      {needing
        .filter(([k]) => taker(k))
        .map(([k]) => (
          <input key={k} type="hidden" name={`listings.${k}`} value={taker(k)} />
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
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={allTicked} onChange={(e) => setTicked(e.target.checked ? people.map((p) => p.MemberKey) : [])} />
              Select all
            </label>
            <button type="button" className="btn-secondary !px-3 !py-1" disabled={undecided.length === 0} onClick={() => setTicked(undecided.map((p) => p.MemberKey))}>
              Select undecided
            </button>
          </div>
          {/* What can be done to those ticked. It is here only while someone is, so that nothing can be done to nobody. */}
          {ticked.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded border border-brand bg-slate-50 p-3 text-sm" role="toolbar" aria-label="What happens to the people ticked" data-testid="closing-actions">
              <strong>{ticked.length} selected</strong>
              {offices.map((o) => (
                <button key={o.OfficeKey} type="button" className="btn-secondary !px-3 !py-1" onClick={() => apply(o.OfficeKey)}>
                  Move to {o.OfficeName}
                </button>
              ))}
              <button type="button" className="btn-secondary !px-3 !py-1" onClick={() => apply(SUSPEND)}>
                Suspend
              </button>
              <button type="button" className="text-brand underline" onClick={() => setTicked([])}>
                Clear selection
              </button>
            </div>
          )}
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
                            ? taker(key)
                              ? `Suspend. ${many(n, "listing")} to ${agentName(taker(key))}.`
                              : `Suspend. ${many(n, "listing")} ${n === 1 ? "needs" : "need"} a new agent, below.`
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
          <h2 id="listings-heading" className="text-base font-semibold">
            2. Resolve listings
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
              <p className="text-sm">
                <strong>
                  {many(given, "listing needs", "listings need")} a new agent.
                </strong>{" "}
                Each agent&rsquo;s listings go to one person.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">{needing.map(([agentKey, name]) => takerChoice(agentKey, name))}</div>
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
              ["Listings given to another agent", given],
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
                {withoutTaker.length > 0 && `${many(withoutTaker.length, "agent's listings need", "agents' listings need")} someone to take them over.`}
              </Message>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAsked(true);
                if (unresolved === 0) setReviewing(true);
              }}
            >
              Review closure
            </button>
            <p className="text-xs text-muted">Nothing is saved yet. You will see exactly what will happen, and confirm it, on the next step.</p>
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
                  <strong>Suspend:</strong>{" "}
                  {beingSuspended.map((p) => (count(p.MemberKey) > 0 ? `${p.name} (${many(count(p.MemberKey), "listing")} to ${agentName(taker(p.MemberKey))})` : p.name)).join(", ")}.
                </li>
              )}
              {gone.length > 0 && (
                <li>
                  <strong>Listings with no agent:</strong> {gone.map(([k, name]) => `${name}'s ${many(count(k), "listing")} to ${agentName(taker(k))}`).join("; ")}.
                </li>
              )}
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
            <div className="flex flex-wrap gap-3">
              <button className="btn">Confirm office closure</button>
              <button type="button" className="btn-secondary" onClick={() => setReviewing(false)}>
                Go back and change
              </button>
            </div>
          </div>
        )}
      </section>

      {!reviewing && listings.length > 0 && (
        <details className="card text-sm" data-testid="closing-listings">
          <summary className="cursor-pointer font-semibold">The {many(listings.length, "listing")} this closing touches</summary>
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
