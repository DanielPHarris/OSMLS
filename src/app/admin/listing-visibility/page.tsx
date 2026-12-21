import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { can } from "@/lib/access";
import { mlsTimes } from "@/lib/market-time";
import { requireMember } from "@/lib/session";
import { getVisibilitySettingsHistory, latestVisibilitySettings } from "@/lib/visibility";
import { saveVisibilitySettingsAction } from "../../admin-actions";

export const metadata: Metadata = { title: "Who sees a listing" };

const SAYS = {
  yes: "Yes. A listing may be filed for the listing brokerage only, on the seller's signed instruction.",
  no: "No. Every listing is seen by every member, as its status allows.",
} as const;

export default async function VisibilitySettingsPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  if (!can(current, "settings")) notFound();
  const settings = await latestVisibilitySettings();
  const history = (await getVisibilitySettingsHistory(current)) ?? [];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Who sees a listing</h1>
        <p className="text-sm text-muted">
          Whether this MLS takes listings filed for the listing brokerage only. Such a listing is seen by people with the brokerage that holds
          it and by MLS staff. No other member can see it or find it, and it is in no feed, client link or client copy. An agent can always
          keep a listing, or its address, from the public while members see it: that is the seller&rsquo;s choice and needs no setting.
        </p>
      </div>
      <section className="card space-y-3" aria-labelledby="visibility-rule-heading" data-testid="visibility-rule">
        <h2 id="visibility-rule-heading" className="text-base font-semibold">
          In force: version <span data-testid="visibility-rule-version">{settings.version}</span>
        </h2>
        <Message tone="attention" role="note">
          A change decides how a listing can be filed from now on. A listing already filed for its brokerage only stays so until someone with
          authority over it, or MLS staff, changes it.
        </Message>
        <ActionForm action={saveVisibilitySettingsAction.bind(null, settings.version)} className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="label">Does this MLS take listings filed for the listing brokerage only?</legend>
            {(["no", "yes"] as const).map((answer) => (
              <label key={answer} className="flex items-start gap-2 text-sm">
                <input type="radio" name="brokerageOnlyAllowed" value={answer} defaultChecked={settings.brokerageOnlyAllowed === (answer === "yes")} className="mt-1" />
                <span>{SAYS[answer]}</span>
              </label>
            ))}
            <FieldError name="brokerageOnlyAllowed" />
          </fieldset>
          <label className="label block">
            Reason for the change
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn">Save</button>
        </ActionForm>
      </section>
      <section className="card space-y-3" aria-labelledby="visibility-history-heading">
        <h2 id="visibility-history-heading" className="text-base font-semibold">
          Changes to this setting
        </h2>
        <ul className="divide-y divide-line text-sm" data-testid="visibility-rule-history">
          {history.map((h) => (
            <li key={h.version} className="space-y-1 py-3">
              <p>
                <strong>Version {h.version}</strong> <span className="text-muted">{formatDateTime(h.at)}</span>
                {h.by ? ` · ${h.by}` : " · As installed"}
              </p>
              <p>{SAYS[h.brokerageOnlyAllowed ? "yes" : "no"]}</p>
              {h.reason && <p className="text-muted">{h.reason}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
