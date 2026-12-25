"use client";

import { useActionState } from "react";
import { openWithSetUpLink, type FormState } from "@/app/actions";
import { Outcome } from "@/components/messages";

/** After staff reset a second step: this link and the member's password, together, let them in to set a new one up. */
export function SetUpLink({ token }: { token: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(openWithSetUpLink.bind(null, token), {});
  return (
    <>
      <h1 className="text-2xl font-semibold">Set up two-step sign-in again</h1>
      <p className="text-sm text-muted">
        MLS staff reset the second step of your sign-in. Enter your password to set up a new authenticator. This link works once; if you do not
        finish, ask staff for another.
      </p>
      <Outcome state={state} />
      <form action={action} className="space-y-3">
        <label className="label block">
          Your password
          <input name="password" type="password" required autoComplete="current-password" className="field w-full" />
        </label>
        <div className="flex justify-end">
          <button className="btn" disabled={pending}>
            {pending ? "Checking…" : "Carry on"}
          </button>
        </div>
      </form>
    </>
  );
}
