"use client";

import { useState } from "react";
import type { ShareFormState } from "@/app/share-actions";
import { Done, Outcome, ShownOnce } from "@/components/messages";
import { useKeptForm } from "@/components/use-kept-form";

type Props = {
  action: (previous: ShareFormState, formData: FormData) => Promise<ShareFormState>;
  expiryDays: readonly number[];
  defaultDays: number;
  maxNoteLength: number;
  emailEnabled: boolean;
};

/** Makes a link for a client and shows it the one time it can be shown. */
export function ShareForm(props: Props) {
  const [round, setRound] = useState(0);
  return <OneLink key={round} {...props} onAgain={() => setRound(round + 1)} />;
}

function OneLink({ action, expiryDays, defaultDays, maxNoteLength, emailEnabled, onAgain }: Props & { onAgain: () => void }) {
  const { state, form, pending } = useKeptForm<ShareFormState>(action);
  if (state.ok)
    return (
      <Done message={state.message!} again="Make another link" onAgain={onAgain}>
        {state.link && (
          <ShownOnce title="The link for your client" value={state.link} copy="Copy link" testId="share-link">
            It is shown only this once. If it is lost, revoke it below and make another.
          </ShownOnce>
        )}
      </Done>
    );
  return (
    <form {...form} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {emailEnabled && (
          <label className="label">
            Client&rsquo;s email (optional)
            <input name="email" type="email" maxLength={254} className="field" />
            {state.errors?.email && <span className="error block">{state.errors.email}</span>}
          </label>
        )}
        <label className="label">
          Link works for
          <select name="days" defaultValue={defaultDays} className="field">
            {expiryDays.map((days) => (
              <option key={days} value={days}>
                {days} days
              </option>
            ))}
          </select>
        </label>
      </div>
      {emailEnabled ? (
        <label className="label block">
          Note to include in the email (optional)
          <textarea name="note" maxLength={maxNoteLength} rows={2} className="field w-full" />
        </label>
      ) : (
        <p className="text-sm text-muted">Email is not set up on this system. Make a link and send it yourself.</p>
      )}
      <button className="btn-secondary" disabled={pending}>
        Make link
      </button>
      <Outcome state={state} shown={state.errors?.email ? ["email"] : []} />
    </form>
  );
}
