import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { can } from "@/lib/access";
import { aiReadingStatus } from "@/lib/fair-housing-ai";
import { MAX_MONTHLY_LIMIT, getFairHousingSettingsHistory, latestFairHousingSettings, type Reader } from "@/lib/fair-housing-settings";
import { mlsTimes } from "@/lib/market-time";
import { requireMember } from "@/lib/session";
import { saveFairHousingSettingsAction } from "../../admin-actions";

export const metadata: Metadata = { title: "Fair housing" };

const SAYS: Record<Reader, string> = {
  rules: "Yes, by the built-in rules. Show a reminder under the remarks box when wording describes who should live in a home. Nothing leaves this server.",
  ai: "Yes, by an AI service. This MLS\u2019s AI provider reads the remarks as they are written and catches more wording. The built-in rules answer whenever it cannot.",
  off: "No. OSMLS says nothing about the wording of remarks.",
};
const ORDER: readonly Reader[] = ["rules", "ai", "off"];

const count = (n: number) => n.toLocaleString("en-US");

export default async function FairHousingSettingsPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  if (!can(current, "settings")) notFound();
  const settings = await latestFairHousingSettings();
  const history = (await getFairHousingSettingsHistory(current)) ?? [];
  const ai = await aiReadingStatus();
  const atLimit = settings.reader === "ai" && ai.checks >= settings.aiMonthlyLimit;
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
            {ORDER.map((answer) => (
              <label key={answer} className="flex items-start gap-2 text-sm">
                <input type="radio" name="reader" value={answer} defaultChecked={settings.reader === answer} disabled={answer === "ai" && !ai.provider} className="mt-1" />
                <span>
                  {SAYS[answer]}
                  {answer === "ai" && !ai.provider && <span className="block text-muted">Not available: this server has no AI provider set up. See the administration guide.</span>}
                </span>
              </label>
            ))}
            <FieldError name="reader" />
          </fieldset>
          <label className="label block">
            AI checks allowed each month
            <input type="number" name="aiMonthlyLimit" min={1} max={MAX_MONTHLY_LIMIT} step={1} defaultValue={settings.aiMonthlyLimit} disabled={!ai.provider} className="field w-40" />
            <span className="block text-sm font-normal text-muted">
              Used only with AI reading. Each pause while someone writes remarks is one check, and this MLS&rsquo;s provider charges for each. At the
              limit the built-in rules answer until the next month.
            </span>
            <FieldError name="aiMonthlyLimit" />
          </label>
          <label className="label block">
            Reason for the change
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
            <FieldError name="reason" />
          </label>
          <button className="btn">Save</button>
        </ActionForm>
      </section>
      <section className="card space-y-3" aria-labelledby="fair-housing-ai-heading" data-testid="fair-housing-ai">
        <h2 id="fair-housing-ai-heading" className="text-base font-semibold">
          AI reading
        </h2>
        <p className="text-sm">
          {ai.provider ? (
            <>
              AI provider connected: <strong data-testid="fair-housing-ai-provider">{ai.provider.label}</strong>
              {ai.provider.model !== "none" && <> (model {ai.provider.model})</>}.
            </>
          ) : (
            <span data-testid="fair-housing-ai-provider">No AI provider is set up on this server.</span>
          )}{" "}
          {settings.reader === "ai" ? (ai.provider ? "AI reading is on." : "AI reading is chosen, so the built-in rules are answering until a provider is set up.") : "AI reading is not on."}
        </p>
        {atLimit && (
          <Message tone="attention" role="note" testId="fair-housing-ai-limit">
            This month&rsquo;s limit has been reached. The built-in rules are answering until next month, or until the limit is raised.
          </Message>
        )}
        <p className="text-sm" data-testid="fair-housing-ai-usage">
          This month ({ai.month}): {count(ai.checks)} of {count(settings.aiMonthlyLimit)} checks used
          {ai.unanswered > 0 && <>; the provider did not answer {count(ai.unanswered)} of them, and the built-in rules did</>}
          {ai.overLimit > 0 && <>; {count(ai.overLimit)} more were answered by the built-in rules after the limit was reached</>}. Tokens the provider
          counted: {count(ai.inputTokens)} in, {count(ai.outputTokens)} out.
        </p>
        <p className="text-sm text-muted">
          What is sent to the provider: the text in the public remarks box as it is typed, including remarks not yet saved or published, and a fixed
          instruction. OSMLS adds no address, listing number, member, office or photograph, but anything a member types into the remarks, a name or
          an address included, goes with them. OSMLS keeps the counts above and nothing of the remarks or the answers. What the provider keeps is in
          its own terms.
        </p>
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
              <p>{SAYS[h.reader]}</p>
              {h.reader === "ai" && <p>Up to {count(h.aiMonthlyLimit)} AI checks a month.</p>}
              {h.reason && <p className="text-muted">{h.reason}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
