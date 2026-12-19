"use client";

import Link from "next/link";
import { useContext, useState } from "react";
import type { FormState } from "@/app/actions";
import { roleLabel } from "@/lib/lookups";
import type { ClosingReview } from "@/lib/office-closing";
import { ActionForm } from "./action-form";
import { FieldError, Message, Refused } from "./messages";

/*
 * Closing an office, asked the way staff think of it: everyone goes to one
 * place, except these few.
 *
 *   1. Where is everyone going?          One answer, and every row shows it by name.
 *   2. Anyone not going?                 A tick beside them, or another office in their row.
 *   3. Who takes over their listings?    Asked only for those ticked, in their row.
 *   4. Review, then confirm.             What will happen, in words, and one button that does it.
 *
 * Nothing is chosen for staff: the first question has no starting answer.
 * Every row says what will happen to that person and to their listings, so the
 * list can be read down and believed. What is sent is each person's outcome by
 * name; the server holds it to what this screen showed and does all of it or
 * none (office-closing.ts).
 */

type Props = {
  review: Pick<ClosingReview, "people" | "offices" | "listings" | "agents"> & { officeKey: string; officeName: string; brokerageKey: string; brokerageName: string };
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
};

/** What staff said of one person, where it differs from the answer for everyone. Null follows that answer. */
type Choice = { suspend: boolean | null; office: string | null };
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
  const [everyone, setEveryone] = useState("");
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [takers, setTakers] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState(false);
  const [asked, setAsked] = useState(false);
  const refused = useContext(Refused)?.errors ?? {};
  const planRefused = [...new Set(Object.entries(refused).filter(([name]) => name !== "reason").map(([, why]) => why))];

  const officeName = (key: string) => offices.find((o) => o.OfficeKey === key)?.OfficeName ?? "";
  const of = (key: string): Choice => choices[key] ?? { suspend: null, office: null };
  const suspended = (key: string) => of(key).suspend ?? everyone === SUSPEND;
  const goesTo = (key: string) => (suspended(key) ? "" : (of(key).office ?? (everyone !== SUSPEND ? everyone : "")));
  const count = (agentKey: string) => listings.filter((l) => l.agentKey === agentKey).length;
  const set = (key: string, change: Partial<Choice>) => setChoices((now) => ({ ...now, [key]: { ...(now[key] ?? { suspend: null, office: null }), ...change } }));

  // Agents whose listings need someone else whatever is chosen: they cannot work on them now.
  const gone = [...new Map(listings.filter((l) => !l.agentCanAct).map((l) => [l.agentKey, l.agentName])).entries()];
  /** Whose listings must be given to another agent: those already unable to work on them, and those suspended here. */
  const needsTaker = (agentKey: string) => count(agentKey) > 0 && (gone.some(([k]) => k === agentKey) || (people.some((p) => p.MemberKey === agentKey) && suspended(agentKey)));
  /** Who can take listings: an agent of the brokerage who will still be active with it. */
  const takersFor = (agentKey: string) => agents.filter((a) => a.MemberKey !== agentKey && !(a.here && suspended(a.MemberKey)));
  const taker = (agentKey: string) => (takersFor(agentKey).some((a) => a.MemberKey === takers[agentKey]) ? takers[agentKey] : "");
  const agentName = (key: string) => agents.find((a) => a.MemberKey === key)?.name ?? "";

  const undecided = people.filter((p) => !suspended(p.MemberKey) && !goesTo(p.MemberKey));
  const withoutTaker = [...gone.map(([k]) => k), ...people.map((p) => p.MemberKey)].filter((k) => needsTaker(k) && !taker(k));
  const unresolved = undecided.length + withoutTaker.length;
  const moving = people.filter((p) => goesTo(p.MemberKey));
  const beingSuspended = people.filter((p) => suspended(p.MemberKey));
  const following = listings.filter((l) => l.agentCanAct && !needsTaker(l.agentKey) && l.servicedHere).length;
  const given = listings.filter((l) => needsTaker(l.agentKey)).length;

  const takerChoice = (agentKey: string, name: string) => (
    <label className="label" key={agentKey}>
      Who takes over {name}&rsquo;s {many(count(agentKey), "listing")}?
      <select value={taker(agentKey)} onChange={(e) => setTakers((now) => ({ ...now, [agentKey]: e.target.value }))} className={`field ${asked && !taker(agentKey) ? "!border-red-600" : ""}`}>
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
      {[...gone.map(([k]) => k), ...people.map((p) => p.MemberKey)]
        .filter((k) => needsTaker(k) && taker(k))
        .map((k) => (
          <input key={k} type="hidden" name={`listings.${k}`} value={taker(k)} />
        ))}

      <div hidden={reviewing} className="space-y-6">
        <section className="card space-y-3" aria-labelledby="everyone-heading" data-testid="closing-everyone">
          <h2 id="everyone-heading" className="text-base font-semibold">
            1. Where is everyone going?
          </h2>
          <p className="text-sm text-muted">
            {many(people.length, "person", "people")} active in this office. Choose for everyone, then change it below for anyone who is different.
          </p>
          <div className="space-y-2 text-sm" role="radiogroup" aria-labelledby="everyone-heading">
            {offices.map((o) => (
              <label key={o.OfficeKey} className="flex items-center gap-2">
                <input type="radio" name="everyone" value={o.OfficeKey} checked={everyone === o.OfficeKey} onChange={() => setEveryone(o.OfficeKey)} />
                Move to {o.OfficeName}
              </label>
            ))}
            <label className="flex items-center gap-2">
              <input type="radio" name="everyone" value={SUSPEND} checked={everyone === SUSPEND} onChange={() => setEveryone(SUSPEND)} />
              Nowhere: suspend everyone
            </label>
          </div>
          {offices.length === 0 && (
            <p className="text-xs text-muted">
              {review.brokerageName} has no other active office, so nobody can be moved within it. To move someone to another firm, move them by themself first.
            </p>
          )}
          {!reviewing && <FieldError name="everyone" />}
        </section>

        {gone.length > 0 && (
          <section className="card space-y-3" aria-labelledby="gone-heading" data-testid="closing-must-give">
            <h2 id="gone-heading" className="text-base font-semibold">
              Listings with no agent able to work on them
            </h2>
            <p className="text-sm text-muted">Their agent has already left or been suspended. Each agent&rsquo;s listings go to one person.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {gone.map(([agentKey, name]) => takerChoice(agentKey, name))}
            </div>
          </section>
        )}

        <section className="card space-y-3" aria-labelledby="people-heading" data-testid="closing-people">
          <h2 id="people-heading" className="text-base font-semibold">
            2. Anyone not going with them?
          </h2>
          <p className="text-sm text-muted">Tick anyone to suspend instead. A listing goes with its agent to their new office; a suspended agent&rsquo;s listings go to the agent you choose.</p>
          <ul className="divide-y divide-line text-sm">
            {people.map((p) => {
              const key = p.MemberKey;
              const n = count(key);
              const out = suspended(key);
              const to = goesTo(key);
              return (
                <li key={key} className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" data-testid="closing-person">
                  <div>
                    <p>
                      <strong>{p.name}</strong> <span className="text-muted">({p.memberId}), {roleLabel(p.role)}{n > 0 && `, ${many(n, "open listing")}`}</span>
                    </p>
                    <p className={!out && !to ? "text-amber-900" : "text-muted"} data-testid="closing-outcome">
                      {out
                        ? n > 0
                          ? taker(key)
                            ? `Suspended. ${many(n, "listing")} ${n === 1 ? "goes" : "go"} to ${agentName(taker(key))}.`
                            : `Suspended. Choose who takes over their ${many(n, "listing")}.`
                          : "Suspended."
                        : to
                          ? n > 0
                            ? `Moves to ${officeName(to)}. ${many(n, "listing")} ${n === 1 ? "moves" : "move"} with them.`
                            : `Moves to ${officeName(to)}.`
                          : "Waiting for your answer to question 1."}
                    </p>
                    {!reviewing && <FieldError name={`person.${key}`} />}
                  </div>
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={out} onChange={(e) => set(key, { suspend: e.target.checked })} aria-label={`Suspend ${p.name} instead`} />
                        Suspend instead
                      </label>
                      {/* Another office for this one person: only where there is more than one to choose from, or they have been taken out of a suspension of everyone. */}
                      {!out && (offices.length > 1 || !to) && offices.length > 0 && (
                        <select value={to} onChange={(e) => set(key, { office: e.target.value || null })} className="field !w-auto" aria-label={`Office ${p.name} moves to`}>
                          {!to && <option value="">Choose their office</option>}
                          {offices.map((o) => (
                            <option key={o.OfficeKey} value={o.OfficeKey}>
                              {o.OfficeName}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    {out && n > 0 && takerChoice(key, p.name)}
                  </div>
                </li>
              );
            })}
          </ul>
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
                {undecided.length > 0 && `${many(undecided.length, "person has", "people have")} nowhere to go yet: answer question 1, or choose for ${undecided.length === 1 ? "them" : "each"}. `}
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
