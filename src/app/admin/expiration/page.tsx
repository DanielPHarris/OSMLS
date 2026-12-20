import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { can, isStaff } from "@/lib/access";
import { agreementsNeedingAttention, getExpirationHistory, getExpirationSettingsForAdmin, ruleText, type AgreementRow } from "@/lib/expiration";
import { EXPIRING_CHOICES, MAX_DAYS_AFTER, MAX_NOTICE_DAYS } from "@/lib/expiration-rules";
import { formatDate } from "@/lib/format";
import { mlsTimes } from "@/lib/market-time";
import { requireMember } from "@/lib/session";
import { saveExpirationSettingsAction } from "../../admin-actions";

export const metadata: Metadata = { title: "Listing expiry" };

function Listings({ rows, total, testId }: { rows: AgreementRow[]; total: number; testId: string }) {
  if (total === 0) return <p className="text-sm text-muted">None.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm" data-testid={testId}>
        <thead>
          <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
            <th className="py-2 pr-3">Listing</th>
            <th className="py-2 pr-3">Status</th>
            <th className="py-2 pr-3">Agreement ends</th>
            <th className="py-2">Listing agent</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.ListingKey} className="border-b border-line align-top last:border-0">
              <td className="py-2 pr-3">
                <Link href={`/listings/${r.ListingKey}`} className="text-brand underline">
                  {r.ListingId}
                </Link>
                <span className="block text-xs text-muted">{r.UnparsedAddress}</span>
              </td>
              <td className="py-2 pr-3">{r.StandardStatus}</td>
              <td className="py-2 pr-3 whitespace-nowrap">{r.ExpirationDate ? formatDate(r.ExpirationDate) : "No date"}</td>
              <td className="py-2">
                {r.agentName}
                {!r.agentWithBrokerage && <span className="block text-xs text-amber-900">No longer with the brokerage, or suspended</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {total > rows.length && <p className="mt-2 text-xs text-muted">The first {rows.length} of {total}.</p>}
    </div>
  );
}

export default async function ExpirationPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  // For MLS staff only: the dates here are confidential.
  if (!isStaff(current)) notFound();
  const attention = (await agreementsNeedingAttention(current))!;
  const settings = await getExpirationSettingsForAdmin(current);
  const history = (await getExpirationHistory(current)) ?? [];
  const pastByStatus = Object.entries(attention.byStatus);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Listing expiry</h1>
        <p className="text-sm text-muted">
          When a listing leaves the market because its listing agreement has ended. These are this MLS&rsquo;s policy, not a standard. OSMLS marks a
          listing Expired by itself, about once an hour, and records that it did so and by which rule.
        </p>
      </div>

      {settings && can(current, "settings") && (
        <section className="card space-y-3" aria-labelledby="expiry-rules-heading" data-testid="expiry-rules">
          <h2 id="expiry-rules-heading" className="text-base font-semibold">
            Rules in force: version <span data-testid="expiry-version">{settings.version}</span>
          </h2>
          <Message tone="attention" role="note" testId="expiry-reach">
            A change applies to agreements that end from now on. A listing already past its agreement&rsquo;s date when you save is left exactly as it
            is, whatever the new rule says: it is never taken off the market by a change of rule.{" "}
            {attention.counts.pastDate === 0
              ? "No open listing is past its date now."
              : `Open and past their dates now: ${pastByStatus.map(([status, n]) => `${n} ${status}`).join(", ")}. They are listed below, for you to deal with one by one.`}
          </Message>
          <ActionForm action={saveExpirationSettingsAction.bind(null, settings.version)} className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="label">How many days after the agreement&rsquo;s last day a listing expires, by its status</legend>
              <p className="text-xs text-muted">
                0 is at the end of that day, in the MLS&rsquo;s time zone. Leave a status blank and listings in it never expire by themselves.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {EXPIRING_CHOICES.map((status) => (
                  <label key={status} className="label">
                    {status}
                    <input name={`days.${status}`} inputMode="numeric" maxLength={3} defaultValue={settings.expiresAfterDays[status] ?? ""} placeholder="Never" className="field" />
                    <span className="text-xs font-normal text-muted">Now: {ruleText(settings.expiresAfterDays[status])}</span>
                    <FieldError name={`days.${status}`} />
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted">At most {MAX_DAYS_AFTER} days.</p>
            </fieldset>
            <label className="label block max-w-xs">
              Days of warning to the listing agent
              <input name="noticeDays" inputMode="numeric" maxLength={2} required defaultValue={settings.noticeDays} className="field" />
              <span className="text-xs font-normal text-muted">
                One email this many days before the agreement&rsquo;s last day, and one when the listing has expired. 0 sends no warning. At most{" "}
                {MAX_NOTICE_DAYS}.
              </span>
              <FieldError name="noticeDays" />
            </label>
            <label className="label block">
              Reason for the change
              <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
              <FieldError name="reason" />
            </label>
            <button className="btn">Save rules</button>
          </ActionForm>
        </section>
      )}

      <section className="card space-y-3" aria-labelledby="past-heading">
        <h2 id="past-heading" className="text-base font-semibold">
          Open, and past the agreement&rsquo;s date ({attention.counts.pastDate})
        </h2>
        <p className="text-sm text-muted">
          Their status never expires by itself, or they were already past their dates when a rule changed. OSMLS leaves these to you. Correct each
          listing: extend the agreement if it was extended, or mark the listing Expired.
        </p>
        <Listings rows={attention.pastDate} total={attention.counts.pastDate} testId="past-date" />
      </section>

      <section className="card space-y-3" aria-labelledby="no-agent-heading">
        <h2 id="no-agent-heading" className="text-base font-semibold">
          Open, with no listing agent able to act ({attention.counts.noAgent})
        </h2>
        <p className="text-sm text-muted">
          The listing agent has left the brokerage that holds the listing, or is suspended. The brokerage&rsquo;s responsible broker, a manager there, or MLS staff
          can change these. Its responsible broker is warned before they expire, if there is one who can act.
        </p>
        <Listings rows={attention.noAgent} total={attention.counts.noAgent} testId="no-agent" />
      </section>

      <section className="card space-y-3" aria-labelledby="no-date-heading">
        <h2 id="no-date-heading" className="text-base font-semibold">
          Open, with no agreement date ({attention.counts.noDate})
        </h2>
        <p className="text-sm text-muted">Entered before the date was asked for. They never expire by themselves until someone gives them one.</p>
        <Listings rows={attention.noDate} total={attention.counts.noDate} testId="no-date" />
      </section>

      {settings && (
        <section className="card overflow-x-auto" aria-labelledby="expiry-history-heading">
          <h2 id="expiry-history-heading" className="mb-3 text-base font-semibold">
            Change record
          </h2>
          <table className="w-full border-collapse text-sm" data-testid="expiry-history">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-3">Version</th>
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">What changed</th>
                <th className="py-2 pr-3">By</th>
                <th className="py-2">Reason</th>
              </tr>
            </thead>
            <tbody>
              {history.map((entry) => (
                <tr key={entry.version} className="border-b border-line align-top last:border-0">
                  <td className="py-2 pr-3">{entry.version}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(entry.at)}</td>
                  <td className="py-2 pr-3">
                    {entry.changes.length === 0
                      ? "Starting rules"
                      : entry.changes.map((c) => (
                          <div key={c.label}>
                            {c.label}: {c.previous} → {c.next}
                          </div>
                        ))}
                  </td>
                  <td className="py-2 pr-3">{entry.by ?? "Installation"}</td>
                  <td className="py-2">{entry.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
