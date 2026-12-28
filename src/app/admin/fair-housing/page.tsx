import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { can } from "@/lib/access";
import { getFairHousingSettingsHistory, latestFairHousingSettings } from "@/lib/fair-housing-settings";
import { mlsTimes } from "@/lib/market-time";
import { requireMember } from "@/lib/session";
import { saveFairHousingSettingsAction } from "../../admin-actions";

export const metadata: Metadata = { title: "Fair housing" };

const SAYS = {
  yes: "Yes. Show a reminder under the remarks box when wording describes who should live in a home.",
  no: "No. OSMLS says nothing about the wording of remarks.",
} as const;

export default async function FairHousingSettingsPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  if (!can(current, "settings")) notFound();
  const settings = await latestFairHousingSettings();
  const history = (await getFairHousingSettingsHistory(current)) ?? [];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Fair housing</h1>
        <p className="text-sm text-muted">
          Whether OSMLS reads a listing&rsquo;s public remarks, as they are written, for common wording about who should live in a home. Where it
          finds some it shows the writer a reminder that quotes the wording and says why it may matter. The writer can change it or leave it.
          Nothing is stopped, kept or reported.
        </p>
      </div>
      <section className="card space-y-3" aria-labelledby="fair-housing-rule-heading" data-testid="fair-housing-rule">
        <h2 id="fair-housing-rule-heading" className="text-base font-semibold">
          In force: version <span data-testid="fair-housing-rule-version">{settings.version}</span>
        </h2>
        <Message tone="attention" role="note">
          The reminders cover common, plainly stated wording and not everything. A listing that draws no reminder has not been checked for
          compliance with fair housing law. Members can report a listing under &ldquo;Fair housing&rdquo;, and those reports come to the Flags
          screen.
        </Message>
        <ActionForm action={saveFairHousingSettingsAction.bind(null, settings.version)} className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="label">Does this MLS show fair housing reminders?</legend>
            {(["yes", "no"] as const).map((answer) => (
              <label key={answer} className="flex items-start gap-2 text-sm">
                <input type="radio" name="remindersOn" value={answer} defaultChecked={settings.remindersOn === (answer === "yes")} className="mt-1" />
                <span>{SAYS[answer]}</span>
              </label>
            ))}
            <FieldError name="remindersOn" />
          </fieldset>
          <label className="label block">
            Reason for the change
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn">Save</button>
        </ActionForm>
      </section>
      <section className="card space-y-3" aria-labelledby="fair-housing-history-heading">
        <h2 id="fair-housing-history-heading" className="text-base font-semibold">
          Changes to this setting
        </h2>
        <ul className="divide-y divide-line text-sm" data-testid="fair-housing-rule-history">
          {history.map((h) => (
            <li key={h.version} className="space-y-1 py-3">
              <p>
                <strong>Version {h.version}</strong> <span className="text-muted">{formatDateTime(h.at)}</span>
                {h.by ? ` · ${h.by}` : " · As installed"}
              </p>
              <p>{SAYS[h.remindersOn ? "yes" : "no"]}</p>
              {h.reason && <p className="text-muted">{h.reason}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
