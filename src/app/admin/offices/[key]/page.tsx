import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { mlsTimes } from "@/lib/market-time";
import { can, canSeeMembers, isStaff } from "@/lib/access";
import { fieldLabel } from "@/lib/format";
import { POSITIONS, roleLabel } from "@/lib/lookups";
import { brokerageChangeWarning, getOfficeForAdmin, listMainOffices } from "@/lib/offices";
import { requireMember } from "@/lib/session";
import { endPositionAction, givePositionAction, transferWithOfficeAction, setMainOfficeAction, setOfficeStatusAction, updateOfficeAction } from "../../../admin-actions";

export default async function OfficePage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ closed?: string }> }) {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  // Null for anyone who may not administer, and for an office that does not exist, alike.
  const found = await getOfficeForAdmin(current, (await params).key);
  if (!found) notFound();
  // After a closing: how many were moved, suspended, followed their agent, and were given to another.
  const closed = /^\d+-\d+-\d+-\d+$/.test((await searchParams).closed ?? "") ? (await searchParams).closed!.split("-") : null;
  const { office: o, brokerage, main, branches, members, history, openListings, heldElsewhere, leftBehind, positions, candidates } = found;
  const responsible = positions.filter((p) => p.Position === "Responsible Broker" && p.inEffect);
  const answersFor = responsible.find((p) => p.OfficeKey != null) ?? responsible[0] ?? null;
  const mainOffices = await listMainOffices();
  const officeNames = new Map(mainOffices.map((m) => [m.OfficeKey, m.OfficeName]));
  const active = o.OfficeStatus === "Active";
  const shown = (field: string, value: string | null) => (value == null ? "—" : field === "MainOfficeKey" ? (officeNames.get(value) ?? value) : value);
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/offices" className="text-sm text-brand">
          ← All offices
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">{o.OfficeName}</h1>
        <p className="text-sm text-muted" data-testid="office-summary">
          {o.OfficeMlsId} · {main ? `Branch of ${main.OfficeName}` : "Main office"}
          {branches.length > 0 && ` with ${branches.length} ${branches.length === 1 ? "branch" : "branches"}`}
          {" · Brokerage: "}
          <span data-testid="office-brokerage-name">{brokerage.BrokerageName}</span>
        </p>
      </div>

      {closed && (
        <Message tone="done" testId="office-closed">
          Office closed. {closed[0]} moved, {closed[1]} suspended. {closed[2]} {closed[2] === "1" ? "listing" : "listings"} went with their agents, and {closed[3]} {closed[3] === "1" ? "was" : "were"} given to
          another agent.
        </Message>
      )}
      {heldElsewhere > 0 && (
        <Message tone="attention" role="note" testId="held-elsewhere">
          {heldElsewhere} open {heldElsewhere === 1 ? "listing" : "listings"} serviced from this office {heldElsewhere === 1 ? "is" : "are"} held by another brokerage,
          left with it when this office changed brokerage. This office&rsquo;s people cannot change {heldElsewhere === 1 ? "it" : "them"}. The
          brokerage that holds {heldElsewhere === 1 ? "it" : "them"} can reassign {heldElsewhere === 1 ? "it" : "them"} to its own agents.
        </Message>
      )}

      {leftBehind.length > 0 && isStaff(current) && (
        <section className="card space-y-3" aria-labelledby="left-behind-heading" data-testid="left-behind">
          <h2 id="left-behind-heading" className="text-base font-semibold">
            Transfer listings to {brokerage.BrokerageName}
          </h2>
          <p className="text-sm text-muted">
            Nothing here happens by itself. Tick the listings whose sellers and brokers have agreed that they go with this office. Each goes to{" "}
            {brokerage.BrokerageName} with the agent it has now, and its documents, showing instructions and agreement date go with it. Those you
            leave stay with the brokerage that holds them.
          </p>
          <ActionForm action={transferWithOfficeAction.bind(null, o.OfficeKey, brokerage.BrokerageKey)} className="space-y-3">
            <ul className="divide-y divide-line text-sm">
              {leftBehind.map((l) => (
                <li key={l.ListingKey} className="py-2">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" name="listings" value={`${l.ListingKey}@${l.asOf.toISOString()}`} disabled={!l.agentCanTakeIt} className="mt-1" />
                    <span>
                      <Link href={`/listings/${l.ListingKey}`} className="text-brand underline">
                        {l.ListingId}
                      </Link>{" "}
                      {l.UnparsedAddress}
                      <span className="block text-xs text-muted">
                        Held by {l.heldBy}. Agent: {l.agentName}
                        {!l.agentCanTakeIt && ". Its agent is not an active agent of this brokerage: transfer it from the listing itself, to an agent you choose."}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <FieldError name="listings" />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="label">
                Reason
                <input name="reason" required maxLength={500} className="field" />
                <FieldError name="reason" />
              </label>
              <label className="label">
                Who authorized it
                <input name="authorizedBy" required maxLength={500} className="field" />
                <FieldError name="authorizedBy" />
              </label>
            </div>
            <button className="btn-secondary">Transfer the ticked listings</button>
          </ActionForm>
        </section>
      )}

      <section className="card space-y-3" aria-labelledby="details-heading" data-testid="office-details">
        <h2 id="details-heading" className="text-base font-semibold">
          Details
        </h2>
        <ActionForm action={updateOfficeAction.bind(null, o.OfficeKey)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="label">
              Office name
              <input name="name" required maxLength={120} defaultValue={o.OfficeName} className="field" />
              <FieldError name="name" />
            </label>
            <label className="label">
              Office ID
              <input name="officeId" required maxLength={40} defaultValue={o.OfficeMlsId} className="field" />
              <FieldError name="officeId" />
            </label>
            <label className="label">
              Phone (optional)
              <input name="phone" maxLength={40} defaultValue={o.OfficePhone ?? ""} className="field" />
            </label>
            <label className="label">
              City (optional)
              <input name="city" maxLength={80} defaultValue={o.OfficeCity ?? ""} className="field" />
            </label>
            <label className="label">
              State (optional)
              <input name="state" maxLength={40} defaultValue={o.OfficeStateOrProvince ?? ""} className="field" />
            </label>
          </div>
          <button className="btn">Save details</button>
        </ActionForm>
      </section>

      <section className="card space-y-3" aria-labelledby="brokerage-heading" data-testid="office-brokerage">
        <h2 id="brokerage-heading" className="text-base font-semibold">
          Brokerage
        </h2>
        <p className="text-sm text-muted">
          A brokerage is a main office and its branches, one level deep. Grouping offices changes nothing about who may
          see what: office-only documents and showing details stay with the one office named on a listing.
        </p>
        {branches.length > 0 && (
          <p className="text-sm" data-testid="office-branches">
            Branches:{" "}
            {branches.map((b, i) => (
              <span key={b.OfficeKey}>
                {i > 0 && ", "}
                <Link href={`/admin/offices/${b.OfficeKey}`} className="text-brand underline">
                  {b.OfficeName}
                </Link>
                {b.OfficeStatus !== "Active" && " (inactive)"}
              </span>
            ))}
          </p>
        )}
        <ActionForm action={setMainOfficeAction.bind(null, o.OfficeKey)} className="space-y-3">
          <label className="label block">
            Branch of
            <select name="mainOfficeKey" defaultValue={o.MainOfficeKey ?? ""} className="field">
              <option value="">No one: a main office</option>
              {mainOffices
                .filter((m) => m.OfficeKey !== o.OfficeKey)
                .map((m) => (
                  <option key={m.OfficeKey} value={m.OfficeKey}>
                    {m.OfficeName}
                    {m.OfficeStatus !== "Active" ? " (inactive)" : ""}
                  </option>
                ))}
            </select>
            <FieldError name="mainOfficeKey" />
          </label>
          {openListings > 0 && (
            <>
              <Message tone="attention" role="note" testId="brokerage-warning">
                {brokerageChangeWarning(o.OfficeName, openListings)}
              </Message>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="confirmed" value="yes" className="mt-1" />
                <span>I am authorized to change this office&rsquo;s brokerage.</span>
              </label>
              <FieldError name="confirmed" />
            </>
          )}
          <label className="label block">
            Reason
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn-secondary">Save brokerage</button>
        </ActionForm>
      </section>

      <section className="card space-y-3" aria-labelledby="positions-heading" data-testid="office-positions">
        <h2 id="positions-heading" className="text-base font-semibold">
          Positions
        </h2>
        <p className="text-sm text-muted">
          A position is something a person holds. Putting someone into one, or taking them out, changes nothing about their account or their record,
          and touches no listing. Held for this office, or for the whole of {brokerage.BrokerageName}.
        </p>
        <p className="text-sm" data-testid="office-answers-for">
          {answersFor
            ? `${answersFor.memberName} answers for this office, as responsible broker ${answersFor.OfficeKey ? "of this office" : `for the whole of ${brokerage.BrokerageName}`}.`
            : "Nobody has been put in as responsible broker for this office or for its brokerage."}
        </p>
        {positions.length > 0 && (
          <ul className="divide-y divide-line text-sm" data-testid="office-positions-held">
            {positions.map((p) => (
              <li key={p.PositionKey} className="space-y-2 py-3">
                <p>
                  <strong>{p.Position}</strong>, {p.OfficeKey ? "this office" : `the whole of ${brokerage.BrokerageName}`}:{" "}
                  {canSeeMembers(current) ? (
                    <Link href={`/admin/members/${p.MemberKey}`} className="text-brand underline">
                      {p.memberName}
                    </Link>
                  ) : (
                    p.memberName
                  )}{" "}
                  <span className="text-muted">
                    ({p.memberId}) since {formatDateTime(p.since)}
                  </span>
                  {!p.inEffect && <span className="block text-amber-900">Not in effect: they are suspended, or no longer of a kind that may hold it.</span>}
                </p>
                <ActionForm action={endPositionAction.bind(null, p.PositionKey)} className="flex flex-wrap items-end gap-3">
                  <label className="label min-w-64 flex-1">
                    Reason for ending it
                    <input name="reason" required maxLength={500} className="field" />
                    <FieldError name="reason" />
                  </label>
                  <button className="btn-secondary">End position</button>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
        <ActionForm action={givePositionAction.bind(null, o.OfficeKey)} className="space-y-3 border-t border-line pt-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="label">
              Member
              <select name="memberKey" defaultValue="" required className="field">
                <option value="">Choose one</option>
                {candidates.map((c) => (
                  <option key={c.MemberKey} value={c.MemberKey}>
                    {c.MemberFullName} ({c.MemberMlsId}), {roleLabel(c.OsmlsRole)}, {c.officeName}
                  </option>
                ))}
              </select>
              <FieldError name="memberKey" />
            </label>
            <label className="label">
              Position
              <select name="position" defaultValue="" required className="field">
                <option value="">Choose one</option>
                {POSITIONS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <FieldError name="position" />
            </label>
            <label className="label">
              Held for
              <select name="reach" defaultValue="office" className="field">
                <option value="office">This office</option>
                <option value="brokerage">The whole of {brokerage.BrokerageName}</option>
              </select>
            </label>
          </div>
          <p className="text-xs text-muted">
            A responsible broker and a manager are agents. An administrator may be an agent or brokerage staff. Putting someone in as responsible
            broker where there is one already replaces them.
          </p>
          <label className="label block">
            Reason
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn-secondary">Give position</button>
        </ActionForm>
      </section>

      <section className="card space-y-3" aria-labelledby="status-heading" data-testid="office-status-section">
        <h2 id="status-heading" className="text-base font-semibold">
          Status: <span data-testid="office-status">{o.OfficeStatus}</span>
        </h2>
        <p className="text-sm text-muted">
          An office with active agents, or a main office with active branches, cannot be deactivated. An inactive office
          cannot be given agents. Listings keep the office recorded on them either way.
        </p>
        {active && can(current, "offices") && can(current, "members") && (
          <p className="text-sm">
            <Link href={`/admin/offices/${o.OfficeKey}/close`} className="text-brand underline" data-testid="close-office-link">
              Close this office in one sitting
            </Link>
            : move or suspend everyone in it, deal with its listings, and deactivate it, together.
          </p>
        )}
        <ActionForm action={setOfficeStatusAction.bind(null, o.OfficeKey, active ? "Inactive" : "Active")} className="space-y-3">
          <label className="label block">
            Reason
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn">{active ? "Deactivate office" : "Reactivate office"}</button>
        </ActionForm>
      </section>

      <section className="card" aria-labelledby="members-heading" data-testid="office-members">
        <h2 id="members-heading" className="mb-3 text-base font-semibold">
          Members ({members.length})
        </h2>
        {members.length === 0 ? (
          <p className="text-sm text-muted">No one is in this office.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {members.map((m) => (
              <li key={m.MemberKey} className="flex flex-wrap justify-between gap-3 py-2">
                {canSeeMembers(current) ? (
                  <Link href={`/admin/members/${m.MemberKey}`} className="text-brand underline">
                    {m.MemberFullName}
                  </Link>
                ) : (
                  <span>{m.MemberFullName}</span>
                )}
                <span className="text-muted">
                  {m.MemberMlsId} · {m.MemberStatus === "Active" ? "Active" : "Suspended"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card overflow-x-auto" aria-labelledby="record-heading">
        <h2 id="record-heading" className="mb-3 text-base font-semibold">
          Change record
        </h2>
        {history.length === 0 ? (
          <p className="text-sm text-muted">No administrative changes are recorded for this office.</p>
        ) : (
          <table className="w-full border-collapse text-sm" data-testid="office-history">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">What</th>
                <th className="py-2 pr-3">From</th>
                <th className="py-2 pr-3">To</th>
                <th className="py-2 pr-3">By</th>
                <th className="py-2">Reason</th>
              </tr>
            </thead>
            <tbody>
              {history.map(({ entry, changedByName }) => (
                <tr key={entry.HistoryTransactionalKey} className="border-b border-line last:border-0">
                  <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(entry.ModificationTimestamp)}</td>
                  <td className="py-2 pr-3">
                    {entry.ChangeType}
                    {entry.FieldName !== "OfficeStatus" && `: ${fieldLabel(entry.FieldName)}`}
                  </td>
                  <td className="py-2 pr-3">{shown(entry.FieldName, entry.PreviousValue)}</td>
                  <td className="py-2 pr-3">{shown(entry.FieldName, entry.NewValue)}</td>
                  <td className="py-2 pr-3">{changedByName}</td>
                  <td className="py-2">{entry.OsmlsCorrectionReason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
