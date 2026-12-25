"use client";

import { useActionState } from "react";
import type { MemberFormState } from "@/app/admin-actions";
import { Outcome, ShownOnce } from "@/components/messages";
import { PASSWORD_LINK_HOURS } from "@/lib/rules/local";

/** Staff reset a member's second step. If the link to set a new one up could not be emailed, it is shown here once. */
export function ResetSecondStep({ action }: { action: (previous: MemberFormState, formData: FormData) => Promise<MemberFormState> }) {
  const [state, formAction, pending] = useActionState<MemberFormState, FormData>(action, {});
  return (
    <form action={formAction} className="space-y-3" data-testid="reset-second-step">
      <Outcome state={state} />
      {state.link && (
        <ShownOnce key={state.link} title="Give them this link to set up a new authenticator" value={state.link} copy="Copy link" testId="set-up-link-to-pass-on">
          It is shown only this once, and works once, for {PASSWORD_LINK_HOURS} hours, together with their password. If it is lost, reset again.
        </ShownOnce>
      )}
      {!state.ok && (
        <>
          <label className="label block">
            Reason
            <textarea name="reason" required maxLength={500} rows={2} className="field w-full" aria-invalid={!!state.errors?.reason} />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="confirmed" value="yes" required className="mt-1" />
            <span>
              I have confirmed who I am dealing with, by a way set up beforehand, such as calling a telephone number already on file. Not by the
              email or message that asked for this.
            </span>
          </label>
          <div className="flex justify-end">
            <button className="btn" disabled={pending}>
              {pending ? "Resetting…" : "Reset their second step"}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
