import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, SaysWhatWent } from "@/components/messages";
import { agentsToReassignTo, listingsNeedingAnAgent, type InNeed } from "@/lib/changing-hands";
import { formatDate } from "@/lib/format";
import { requireMember } from "@/lib/session";
import { reassignAllOfAction } from "../admin-actions";

export const metadata: Metadata = { title: "Listings needing an agent" };

const WHY: Record<InNeed["why"], string> = {
  suspended: "is suspended",
  left: "has left the brokerage",
  "office left": "is in an office that has gone to another brokerage",
};

export default async function BrokeragePage() {
  const current = await requireMember();
  // For a responsible broker or manager. For anyone else the page does not exist.
  const listings = await listingsNeedingAnAgent(current);
  if (!listings) notFound();
  const byAgent = new Map<string, InNeed[]>();
  for (const l of listings) byAgent.set(l.agentKey, [...(byAgent.get(l.agentKey) ?? []), l]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Listings needing an agent</h1>
        <p className="text-sm text-muted">
          Open listings your position covers whose agent cannot work on them. You can work on each yourself meanwhile, and give it to another of
          your brokerage&rsquo;s agents. Nothing is reassigned by itself. A listing going to another brokerage is a transfer, which MLS staff make.
        </p>
      </div>
      {listings.length === 0 && (
        <p className="card text-sm text-muted" data-testid="none-in-need">
          None. Every open listing your position covers has an agent who can work on it.
        </p>
      )}
      {/* A group goes once its listings are given, so what happened is said above the groups that remain. */}
      <SaysWhatWent className="space-y-6">
      {await Promise.all(
        [...byAgent.entries()].map(async ([agentKey, theirs]) => {
          // Who the first of them may go to. Each listing is checked by itself when the change is saved.
          const to = (await agentsToReassignTo(current, theirs[0].whose)) ?? [];
          return (
            <section key={agentKey} className="card space-y-3" data-testid="agent-in-need">
              <h2 className="text-base font-semibold">
                {theirs[0].agentName} {WHY[theirs[0].why]}: {theirs.length} {theirs.length === 1 ? "listing" : "listings"}
              </h2>
              <ul className="divide-y divide-line text-sm">
                {theirs.map((l) => (
                  <li key={l.ListingKey} className="py-2">
                    <Link href={`/listings/${l.ListingKey}`} className="text-brand underline">
                      {l.ListingId}
                    </Link>{" "}
                    {l.UnparsedAddress}
                    <span className="block text-xs text-muted">
                      {l.StandardStatus} · serviced from {l.officeName}
                      {l.ExpirationDate && ` · agreement ends ${formatDate(l.ExpirationDate)}`}
                    </span>
                  </li>
                ))}
              </ul>
              <ActionForm goes action={reassignAllOfAction.bind(null, agentKey)} className="space-y-3 border-t border-line pt-3">
                {/* The listings shown above, and only those: one that comes to this agent afterwards is not given with them. */}
                {theirs.map((l) => (
                  <input key={l.ListingKey} type="hidden" name="listings" value={l.ListingKey} />
                ))}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="label">
                    Give {theirs.length === 1 ? "it" : `all ${theirs.length}`} to
                    <select name="toAgent" defaultValue="" required className="field">
                      <option value="">Choose an agent</option>
                      {to.map((a) => (
                        <option key={a.MemberKey} value={a.MemberKey}>
                          {a.MemberFullName} ({a.MemberMlsId}), {a.officeName}
                        </option>
                      ))}
                    </select>
                    <FieldError name="toAgent" />
                  </label>
                  <label className="label">
                    Reason
                    <input name="reason" required maxLength={500} className="field" />
                    <FieldError name="reason" />
                  </label>
                </div>
                <p className="text-xs text-muted">To give them to different agents, open each listing and reassign it there.</p>
                <button className="btn-secondary">Reassign {theirs.length === 1 ? "listing" : "all"}</button>
              </ActionForm>
            </section>
          );
        }),
      )}
      </SaysWhatWent>
    </div>
  );
}
