"use client";

import { useActionState } from "react";
import { endSecondStep, type FormState } from "@/app/actions";
import { Outcome } from "@/components/messages";

/** Turning the second step off takes the member's password and a current code: a session left open is not enough. */
export function TurnOffSecondStep() {
  const [state, action, pending] = useActionState<FormState, FormData>(endSecondStep, {});
  return (
    <details className="text-sm" data-testid="turn-off-second-step">
      <summary className="cursor-pointer text-brand underline">Turn two-step sign-in off</summary>
      <form action={action} className="mt-3 space-y-3">
        <p className="text-muted">Your password alone will then sign you in. You need your password and a current code to turn it off.</p>
        <Outcome state={state} />
        <label className="label block">
          Your password
          <input name="password" type="password" required autoComplete="current-password" className="field w-full" />
        </label>
        <label className="label block">
          Code from your authenticator app
          <input name="code" required autoComplete="one-time-code" inputMode="numeric" className="field w-40 font-mono tracking-widest" />
        </label>
        <div className="flex justify-end">
          <button className="btn-secondary" disabled={pending}>
            {pending ? "Turning it off…" : "Turn it off"}
          </button>
        </div>
      </form>
    </details>
  );
}
