"use client";

import { useActionState } from "react";
import { changePassword, type FormState } from "@/app/actions";
import { Outcome, WhosePassword } from "@/components/messages";
import { MIN_PASSWORD_LENGTH } from "@/lib/rules/local";

/** A member changing their own password. When it has worked the page is drawn again without this form (src/app/account/page.tsx). */
export function ChangePassword({ elsewhere, email }: { elsewhere: number; email: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(changePassword, {});
  return (
    <>
      <p className="text-sm text-muted">
        At least {MIN_PASSWORD_LENGTH} characters. A few words together are easier to remember than a short, complicated one. Changing it signs you out
        everywhere else{elsewhere > 0 ? ` (${elsewhere} other ${elsewhere === 1 ? "place" : "places"} now)` : ""}.
      </p>
      <Outcome state={state} />
      <form action={action} className="space-y-3">
        <WhosePassword email={email} />
        <label className="label block">
          Current password
          <input name="current" type="password" required autoComplete="current-password" className="field w-full" aria-invalid={!!state.errors?.current} />
        </label>
        <label className="label block">
          New password
          <input name="password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" className="field w-full" aria-invalid={!!state.errors?.password} />
        </label>
        <label className="label block">
          New password again
          <input name="confirm" type="password" required autoComplete="new-password" className="field w-full" aria-invalid={!!state.errors?.confirm} />
        </label>
        <div className="flex justify-end">
          <button className="btn" disabled={pending}>
            {pending ? "Changing your password…" : "Change password"}
          </button>
        </div>
      </form>
    </>
  );
}
