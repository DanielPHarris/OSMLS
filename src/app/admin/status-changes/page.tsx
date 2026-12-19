import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { mlsTimes } from "@/lib/market-time";
import { CHANGEABLE_FROM, STATUS_CHANGE_LEVELS, changesFrom, whoMayChange } from "@/lib/rules/status";
import { requireMember } from "@/lib/session";
import { changeName, getStatusChangeHistory, getStatusChangeSettingsForAdmin } from "@/lib/status-changes";
import { saveStatusChangeSettingsAction } from "../../admin-actions";

export const metadata: Metadata = { title: "Status changes" };

const WHO: Record<string, string> = {
  Agent: "Agent: the listing agent, and anyone with a position over the listing",
  Office: "Office: only the responsible broker or a manager",
  Staff: "Staff: only MLS staff, as a correction",
};

export default async function StatusChangesPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  const settings = await getStatusChangeSettingsForAdmin(current);
  if (!settings) notFound();
  const history = (await getStatusChangeHistory(current)) ?? [];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Status changes</h1>
        <p className="text-sm text-muted">
          Who may move a listing from one status to another. These are this MLS&rsquo;s policy, not a standard. MLS staff can always make any
          change as a correction, with a reason. A listing that is Closed, Canceled or Expired is changed only by MLS staff.
        </p>
      </div>

      <section className="card space-y-3" aria-labelledby="status-rules-heading" data-testid="status-rules">
        <h2 id="status-rules-heading" className="text-base font-semibold">
          Rules in force: version <span data-testid="status-rules-version">{settings.version}</span>
        </h2>
        <Message tone="attention" role="note">
          A change decides who may make each change of status from the moment you save. It alters no listing, and nothing already done. What a
          listing needs before it may go to a status, such as a close price, is checked as before, whoever is acting.
        </Message>
        <ul className="text-xs text-muted">
          {STATUS_CHANGE_LEVELS.map((level) => (
            <li key={level}>{WHO[level]}</li>
          ))}
        </ul>
        <ActionForm action={saveStatusChangeSettingsAction.bind(null, settings.version)} className="space-y-4">
          {CHANGEABLE_FROM.map((from) => (
            <fieldset key={from} className="space-y-2 border-t border-line pt-3">
              <legend className="label">From {from}</legend>
              <div className="grid gap-3 sm:grid-cols-4">
                {changesFrom(from).map((to) => (
                  <label key={to} className="label">
                    to {to}
                    <select name={changeName(from, to)} defaultValue={whoMayChange(settings.rules, from, to)} className="field" aria-label={changeName(from, to)}>
                      {STATUS_CHANGE_LEVELS.map((level) => (
                        <option key={level}>{level}</option>
                      ))}
                    </select>
                    <FieldError name={changeName(from, to)} />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <label className="label block">
            Reason for the change
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn">Save rules</button>
        </ActionForm>
      </section>

      <section className="card space-y-3" aria-labelledby="status-history-heading">
        <h2 id="status-history-heading" className="text-base font-semibold">
          Changes to these rules
        </h2>
        <ul className="divide-y divide-line text-sm" data-testid="status-rules-history">
          {history.map((h) => (
            <li key={h.version} className="space-y-1 py-3">
              <p>
                <strong>Version {h.version}</strong> <span className="text-muted">{formatDateTime(h.at)}</span>
                {h.by ? ` · ${h.by}` : " · As installed: what a listing agent could change before this was a setting"}
              </p>
              {h.reason && <p>{h.reason}</p>}
              {h.changes.map((c) => (
                <p key={c.label} className="text-muted">
                  {c.label}: {c.previous} → {c.next}
                </p>
              ))}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
