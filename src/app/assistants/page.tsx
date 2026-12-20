import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError } from "@/components/messages";
import { assistantsFor, type Appointment } from "@/lib/assistants";
import { roleLabel } from "@/lib/lookups";
import { mlsTimes } from "@/lib/market-time";
import { requireMember } from "@/lib/session";
import { decideAssistantAction, endAssistantAction, nameAssistantAction } from "../admin-actions";

export const metadata: Metadata = { title: "Assistants" };

const HOW = {
  Agent: "At this MLS an assistant is yours as soon as you name them.",
  Broker: "At this MLS a responsible broker or manager approves an assistant you name. Until then they have nothing of yours.",
  Staff: "At this MLS only MLS staff appoint an assistant. Ask them to appoint yours.",
};

export default async function AssistantsPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  const shown = await assistantsFor(current);
  if (!shown) notFound();
  const { mine, assisting, theirListings, inReach, candidates, appointedBy, isAgent } = shown;
  const End = ({ a, label }: { a: Appointment; label: string }) => (
    <ActionForm action={endAssistantAction.bind(null, a.AssistantKey)}>
      <button className="btn-secondary !px-3 !py-1">{label}</button>
    </ActionForm>
  );
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Assistants</h1>
        <p className="text-sm text-muted">
          An assistant can do, to the listings an agent is the listing agent of, what that agent can do as their agent: nothing of anyone
          else&rsquo;s, and nothing an agent holds by a position. An assistant is not shown when a listing&rsquo;s agreement ends. What an assistant changes is recorded as theirs, on the agent&rsquo;s behalf.
        </p>
      </div>

      {isAgent && (
        <section className="card space-y-3" aria-labelledby="mine-heading" data-testid="my-assistants">
          <h2 id="mine-heading" className="text-base font-semibold">
            Your assistants
          </h2>
          <p className="text-sm text-muted">{HOW[appointedBy]}</p>
          {mine.length === 0 && <p className="text-sm text-muted">You have none.</p>}
          <ul className="divide-y divide-line text-sm">
            {mine.map((a) => (
              <li key={a.AssistantKey} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  {a.assistant}
                  <span className="block text-xs text-muted">
                    {a.Status === "Active" ? `Your assistant since ${formatDateTime(a.since)}` : `Waiting for approval since ${formatDateTime(a.since)}. They have nothing of yours yet.`}
                  </span>
                </span>
                <End a={a} label={a.Status === "Active" ? "End" : "Withdraw"} />
              </li>
            ))}
          </ul>
          {appointedBy !== "Staff" && (
            <ActionForm action={nameAssistantAction} className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
              <label className="label min-w-64 flex-1">
                Name an assistant
                <select name="assistantKey" defaultValue="" required className="field">
                  <option value="">Choose someone at your brokerage</option>
                  {candidates.map((c) => (
                    <option key={c.MemberKey} value={c.MemberKey}>
                      {c.MemberFullName} ({c.MemberMlsId}), {roleLabel(c.OsmlsRole)}
                    </option>
                  ))}
                </select>
                <FieldError name="assistantKey" />
              </label>
              <button className="btn-secondary">{appointedBy === "Agent" ? "Make them my assistant" : "Ask for approval"}</button>
            </ActionForm>
          )}
        </section>
      )}

      <section className="card space-y-3" aria-labelledby="assisting-heading" data-testid="assisting">
        <h2 id="assisting-heading" className="text-base font-semibold">
          Agents you assist
        </h2>
        {assisting.length === 0 && <p className="text-sm text-muted">None.</p>}
        <ul className="divide-y divide-line text-sm">
          {assisting.map((a) => (
            <li key={a.AssistantKey} className="py-2">
              {a.agent}
              <span className="block text-xs text-muted">Since {formatDateTime(a.since)}</span>
              <ul className="mt-1 space-y-1">
                {theirListings
                  .filter((l) => l.agentKey === a.agentKey)
                  .map((l) => (
                    <li key={l.ListingKey}>
                      <Link href={`/listings/${l.ListingKey}`} className="text-brand underline">
                        {l.ListingId}
                      </Link>{" "}
                      {l.UnparsedAddress} <span className="text-muted">· {l.StandardStatus}</span>
                    </li>
                  ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      {inReach.length > 0 && (
        <section className="card space-y-3" aria-labelledby="reach-heading" data-testid="assistants-in-reach">
          <h2 id="reach-heading" className="text-base font-semibold">
            Assistants of the agents you answer for
          </h2>
          <ul className="divide-y divide-line text-sm">
            {inReach.map((a) => (
              <li key={a.AssistantKey} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  {a.assistant} {a.Status === "Active" ? "assists" : "has been named by"} {a.agent}
                  <span className="block text-xs text-muted">{a.Status === "Active" ? `Since ${formatDateTime(a.since)}` : `Waiting for approval since ${formatDateTime(a.since)}`}</span>
                </span>
                <span className="flex flex-wrap gap-2">
                  {a.Status === "Requested" && (
                    <ActionForm action={decideAssistantAction.bind(null, a.AssistantKey, true)}>
                      <button className="btn-secondary !px-3 !py-1">Approve</button>
                    </ActionForm>
                  )}
                  <End a={a} label={a.Status === "Active" ? "End" : "Decline"} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
