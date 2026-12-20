import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { can } from "@/lib/access";
import { APPOINTED_BY, APPOINTED_BY_TEXT, getAssistantSettingsHistory, latestAssistantSettings } from "@/lib/assistants";
import { mlsTimes } from "@/lib/market-time";
import { requireMember } from "@/lib/session";
import { saveAssistantSettingsAction } from "../../admin-actions";

export const metadata: Metadata = { title: "Assistants" };

export default async function AssistantSettingsPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  if (!can(current, "settings")) notFound();
  const settings = await latestAssistantSettings();
  const history = (await getAssistantSettingsHistory(current)) ?? [];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Assistants</h1>
        <p className="text-sm text-muted">
          How an agent comes to have an assistant at this MLS. An assistant can do, to that one agent&rsquo;s own listings, what the agent can
          do as their agent. MLS staff who manage members can always appoint or end one, on a member&rsquo;s page.
        </p>
      </div>
      <section className="card space-y-3" aria-labelledby="assistant-rule-heading" data-testid="assistant-rule">
        <h2 id="assistant-rule-heading" className="text-base font-semibold">
          In force: version <span data-testid="assistant-rule-version">{settings.version}</span>
        </h2>
        <Message tone="attention" role="note">
          A change decides how the next assistant is appointed. Appointments already made stand, and each can still be ended by the agent, by a
          responsible broker or manager who answers for the agent, or by MLS staff.
        </Message>
        <ActionForm action={saveAssistantSettingsAction.bind(null, settings.version)} className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="label">Who appoints an assistant</legend>
            {APPOINTED_BY.map((who) => (
              <label key={who} className="flex items-start gap-2 text-sm">
                <input type="radio" name="appointedBy" value={who} defaultChecked={settings.appointedBy === who} className="mt-1" />
                <span>{APPOINTED_BY_TEXT[who]}</span>
              </label>
            ))}
            <FieldError name="appointedBy" />
          </fieldset>
          <label className="label block">
            Reason for the change
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn">Save</button>
        </ActionForm>
      </section>
      <section className="card space-y-3" aria-labelledby="assistant-history-heading">
        <h2 id="assistant-history-heading" className="text-base font-semibold">
          Changes to this setting
        </h2>
        <ul className="divide-y divide-line text-sm" data-testid="assistant-rule-history">
          {history.map((h) => (
            <li key={h.version} className="space-y-1 py-3">
              <p>
                <strong>Version {h.version}</strong> <span className="text-muted">{formatDateTime(h.at)}</span>
                {h.by ? ` · ${h.by}` : " · As installed"}
              </p>
              <p>{APPOINTED_BY_TEXT[h.appointedBy]}</p>
              {h.reason && <p className="text-muted">{h.reason}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
