import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { roleLabel } from "@/lib/lookups";
import { reviewClosing } from "@/lib/office-closing";
import { requireMember } from "@/lib/session";
import { closeOfficeAction } from "../../../../admin-actions";

export const metadata: Metadata = { title: "Close office" };

/**
 * Closing an office, on one screen: what becomes of each person in it and of
 * each listing the closing touches, and one reason. Nothing is saved until all
 * of it can be, and it is held to what this screen showed.
 */
export default async function CloseOfficePage({ params }: { params: Promise<{ key: string }> }) {
  const current = await requireMember();
  const { key } = await params;
  // Null for anyone who does not hold both "Manage offices" and "Manage members".
  const review = await reviewClosing(current, key);
  if (!review) notFound();
  const { office: o, people, offices, listings, agents } = review;
  const back = (
    <Link href={`/admin/offices/${o.OfficeKey}`} className="text-sm text-brand">
      ← Back to {o.OfficeName}
    </Link>
  );
  if (review.stopped)
    return (
      <div className="space-y-4">
        {back}
        <h1 className="text-2xl font-semibold">Close {o.OfficeName}</h1>
        <Message tone="refused" role="alert" testId="closing-stopped">
          {review.stopped}
        </Message>
      </div>
    );
  // Agents whose listings must go to someone else whatever is chosen: they cannot work on them now.
  const cannotAct = [...new Map(listings.filter((l) => !l.agentCanAct).map((l) => [l.agentKey, l.agentName])).entries()];
  // Agents of this office with listings: if they are suspended here, theirs must go to someone else too.
  const mightBeSuspended = people.filter((p) => p.role === "agent" && listings.some((l) => l.agentKey === p.MemberKey));
  const count = (agentKey: string) => listings.filter((l) => l.agentKey === agentKey).length;
  const GiveTo = ({ agentKey, name, required }: { agentKey: string; name: string; required: boolean }) => (
    <label className="label">
      {name}&rsquo;s {count(agentKey)} {count(agentKey) === 1 ? "listing goes" : "listings go"} to
      <select name={`listings.${agentKey}`} defaultValue="" required={required} className="field">
        <option value="">{required ? "Choose an agent" : "Nobody: they are staying"}</option>
        {agents
          .filter((a) => a.MemberKey !== agentKey)
          .map((a) => (
            <option key={a.MemberKey} value={a.MemberKey}>
              {a.name} ({a.memberId}), {a.here ? "this office, moving" : a.officeName}
            </option>
          ))}
      </select>
      <FieldError name={`listings.${agentKey}`} />
    </label>
  );
  return (
    <div className="space-y-6">
      <div>
        {back}
        <h1 className="mt-1 text-2xl font-semibold">Close {o.OfficeName}</h1>
        <p className="text-sm text-muted">
          {review.brokerageName}. {people.length} {people.length === 1 ? "person" : "people"} active here, and {listings.length} open{" "}
          {listings.length === 1 ? "listing" : "listings"} to deal with. Everything below is done together or not at all: nobody is left in a closed
          office, and no listing is left without someone able to work on it. Every change is recorded with the one reason you give.
        </p>
      </div>
      <ActionForm action={closeOfficeAction.bind(null, o.OfficeKey)} className="space-y-6">
        {/* What this screen showed. The closing is held to it. */}
        <input type="hidden" name="shownBrokerage" value={o.OsmlsBrokerageKey} />
        {people.map((p) => (
          <input key={p.MemberKey} type="hidden" name="shownPeople" value={p.MemberKey} />
        ))}
        {listings.map((l) => (
          <input key={l.ListingKey} type="hidden" name="shownListings" value={`${l.ListingKey}@${l.asOf}`} />
        ))}

        <section className="card space-y-3" aria-labelledby="people-heading" data-testid="closing-people">
          <h2 id="people-heading" className="text-base font-semibold">
            People
          </h2>
          {offices.length === 0 && (
            <Message tone="attention" role="note">
              {review.brokerageName} has no other active office, so nobody can be moved within it. Each person can only be suspended here. To move
              someone to another firm, move them by themself first.
            </Message>
          )}
          <label className="label block max-w-md">
            What happens to everyone
            {/* Nothing is chosen for staff: neither an office nor a suspension is ever the starting value. */}
            <select name="everyone" defaultValue="" className="field">
              <option value="">Choose what happens to everyone</option>
              {offices.map((d) => (
                <option key={d.OfficeKey} value={d.OfficeKey}>
                  Move to {d.OfficeName}
                </option>
              ))}
              <option value="suspend">Suspend everyone</option>
            </select>
            <FieldError name="everyone" />
          </label>
          <p className="text-xs text-muted">Unless you choose otherwise for someone below. You may leave this unchosen if you choose for every person.</p>
          <ul className="divide-y divide-line text-sm">
            {people.map((p) => (
              <li key={p.MemberKey} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  {p.name} <span className="text-muted">({p.memberId}), {roleLabel(p.role)}{count(p.MemberKey) > 0 && `, ${count(p.MemberKey)} open ${count(p.MemberKey) === 1 ? "listing" : "listings"}`}</span>
                  <FieldError name={`person.${p.MemberKey}`} />
                </span>
                <select name={`person.${p.MemberKey}`} defaultValue="" className="field !w-auto" aria-label={`What becomes of ${p.name}`}>
                  <option value="">As everyone</option>
                  {offices.map((d) => (
                    <option key={d.OfficeKey} value={d.OfficeKey}>
                      Move to {d.OfficeName}
                    </option>
                  ))}
                  <option value="suspend">Suspend</option>
                </select>
              </li>
            ))}
          </ul>
        </section>

        <section className="card space-y-3" aria-labelledby="listings-heading" data-testid="closing-listings">
          <h2 id="listings-heading" className="text-base font-semibold">
            Listings
          </h2>
          <p className="text-sm text-muted">
            Each stays with {review.brokerageName}. A listing whose agent is moved goes with them to their new office, with nothing else about it
            changed. A listing whose agent is suspended, or cannot work on it, is given to the agent you choose.
          </p>
          {cannotAct.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2" data-testid="closing-must-give">
              {cannotAct.map(([agentKey, name]) => (
                <GiveTo key={agentKey} agentKey={agentKey} name={`${name}, who cannot work on them,`} required />
              ))}
            </div>
          )}
          {mightBeSuspended.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm">If you suspend any of these agents, say who their listings go to:</p>
              <div className="grid gap-3 sm:grid-cols-2" data-testid="closing-if-suspended">
                {mightBeSuspended.map((p) => (
                  <GiveTo key={p.MemberKey} agentKey={p.MemberKey} name={p.name} required={false} />
                ))}
              </div>
            </div>
          )}
          <ul className="divide-y divide-line text-sm">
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
        </section>

        <section className="card space-y-3">
          <label className="label block">
            Reason, recorded on every change
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn">Close {o.OfficeName}</button>
        </section>
      </ActionForm>
    </div>
  );
}
