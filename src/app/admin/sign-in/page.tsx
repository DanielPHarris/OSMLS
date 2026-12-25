import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { can } from "@/lib/access";
import { mlsTimes } from "@/lib/market-time";
import { requireMember } from "@/lib/session";
import { SECOND_STEP_REQUIRED_FOR, SECOND_STEP_REQUIRED_LABELS, getSignInSettingsHistory, latestSignInSettings } from "@/lib/sign-in-settings";
import { saveSignInSettingsAction } from "../../admin-actions";

export const metadata: Metadata = { title: "Sign-in security" };

export default async function SignInSettingsPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  if (!can(current, "staff")) notFound();
  const settings = await latestSignInSettings();
  const history = (await getSignInSettingsHistory(current)) ?? [];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Sign-in security</h1>
        <p className="text-sm text-muted">
          Who must have a second step at sign-in: a six-digit code from an authenticator app, asked for after the password. Any member may turn
          it on for themself whatever is chosen here. Requiring it of MLS staff is the first thing to do: a staff account can change everyone
          else&rsquo;s access.
        </p>
      </div>
      <section className="card space-y-3" aria-labelledby="sign-in-rule-heading" data-testid="sign-in-rule">
        <h2 id="sign-in-rule-heading" className="text-base font-semibold">
          In force: version <span data-testid="sign-in-rule-version">{settings.version}</span>
        </h2>
        <Message tone="attention" role="note">
          Anyone this now covers who has no second step is taken to set one up before they can do anything else: at their next sign-in, or at
          their next click if they are signed in. That includes you. Have an authenticator app ready on your phone before you save.
        </Message>
        <ActionForm action={saveSignInSettingsAction.bind(null, settings.version)} className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="label">Who must have a second step?</legend>
            {SECOND_STEP_REQUIRED_FOR.map((who) => (
              <label key={who} className="flex items-start gap-2 text-sm">
                <input type="radio" name="secondStepRequiredFor" value={who} defaultChecked={settings.secondStepRequiredFor === who} className="mt-1" />
                <span>{SECOND_STEP_REQUIRED_LABELS[who]}</span>
              </label>
            ))}
            <FieldError name="secondStepRequiredFor" />
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="label">May a member have a device of their own trusted for 30 days?</legend>
            {(["yes", "no"] as const).map((answer) => (
              <label key={answer} className="flex items-start gap-2 text-sm">
                <input type="radio" name="trustedDevicesAllowed" value={answer} defaultChecked={settings.trustedDevicesAllowed === (answer === "yes")} className="mt-1" />
                <span>
                  {answer === "yes"
                    ? "Yes. At the code, a member may tick “Trust this device”: that browser then signs in with their password alone until 30 days after they last entered a code, however often they sign in."
                    : "No. A code is asked at every sign-in. Devices trusted before are trusted no longer, from the moment this is saved."}
                </span>
              </label>
            ))}
            <FieldError name="trustedDevicesAllowed" />
          </fieldset>
          <label className="label block">
            Reason for the change
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <div className="flex justify-end">
            <button className="btn">Save</button>
          </div>
        </ActionForm>
      </section>
      <section className="card space-y-3" aria-labelledby="sign-in-history-heading">
        <h2 id="sign-in-history-heading" className="text-base font-semibold">
          Changes to this setting
        </h2>
        <ul className="divide-y divide-line text-sm" data-testid="sign-in-rule-history">
          {history.map((h) => (
            <li key={h.version} className="space-y-1 py-3">
              <p>
                <strong>Version {h.version}</strong> <span className="text-muted">{formatDateTime(h.at)}</span>
                {h.by ? ` · ${h.by}` : " · As installed"}
              </p>
              <p>
                Required of: {SECOND_STEP_REQUIRED_LABELS[h.secondStepRequiredFor]}. Trusted devices: {h.trustedDevicesAllowed ? "allowed" : "not allowed"}.
              </p>
              {h.reason && <p className="text-muted">{h.reason}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
