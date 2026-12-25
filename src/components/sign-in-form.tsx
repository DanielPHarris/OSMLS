"use client";

import Link from "next/link";
import { useState } from "react";
import { Outcome } from "@/components/messages";
import { useActionState } from "react";
import { finishSignIn, signIn, type FormState } from "@/app/actions";

export function SignInForm({ trustAllowed }: { trustAllowed: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(signIn, {});
  // The password was right and the account has a second step: nobody is signed in until it is given.
  if (state.secondStep) return <SecondStep trustAllowed={trustAllowed} />;
  return (
    <form action={action} className="mt-4 space-y-4">
      <Outcome state={state} />
      <label className="label">
        Email
        <input name="email" type="email" required autoComplete="username" defaultValue={state.values?.email} className="field" />
      </label>
      <label className="label">
        Password
        <input name="password" type="password" required autoComplete="current-password" className="field" />
      </label>
      <button className="btn w-full" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
      <p className="text-center text-sm">
        <Link href="/forgot-password" className="text-brand underline">
          Forgot password?
        </Link>
      </p>
    </form>
  );
}

/** The second step: a code from the member's authenticator app, or one of their recovery codes. */
function SecondStep({ trustAllowed }: { trustAllowed: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(finishSignIn, { secondStep: true });
  const [recovery, setRecovery] = useState(false);
  // A recovery code typed where the authenticator's code is asked for is checked as a recovery code, and one that is
  // refused leaves the member on the recovery screen, where the message makes sense.
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.values?.kind === "recovery") setRecovery(true);
  }
  // Run out, or ended by too many wrong codes: there is nothing left to finish.
  if (!state.secondStep)
    return (
      <div className="mt-4 space-y-4" data-testid="second-step-over">
        <Outcome state={state} />
        {/* A whole new page, so that this form starts again from the password. */}
        <a href="/sign-in" className="btn block w-full text-center">
          Sign in again
        </a>
      </div>
    );
  return (
    <form action={action} className="mt-4 space-y-4" data-testid="second-step">
      <p className="text-sm">
        {recovery ? "Enter one of the recovery codes you saved when you set up two-step sign-in. Each works once." : "Your password is right. Now enter the six-digit code from your authenticator app."}
      </p>
      <Outcome state={state} />
      <label className="label">
        {recovery ? "Recovery code" : "Code"}
        <input
          key={recovery ? "recovery" : "code"}
          name="code"
          required
          autoFocus
          // A recovery code is not in any authenticator: the browser is not asked to offer one there.
          autoComplete={recovery ? "off" : "one-time-code"}
          inputMode={recovery ? "text" : "numeric"}
          className="field font-mono tracking-widest"
        />
      </label>
      {trustAllowed && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="trust" value="yes" className="mt-1" />
          <span>
            Trust this device for 30 days: sign in here with your password alone, and a code once a month.{" "}
            <span className="text-muted">Only on a computer or phone that is yours alone.</span>
          </span>
        </label>
      )}
      <button className="btn w-full" disabled={pending}>
        {pending ? "Checking…" : "Finish signing in"}
      </button>
      <p className="text-center text-sm">
        <button type="button" className="text-brand underline" onClick={() => setRecovery(!recovery)}>
          {recovery ? "Use a code from my authenticator app" : "I have lost my phone: use a recovery code"}
        </button>
      </p>
      <p className="text-center text-sm text-muted">Lost your phone and your recovery codes? Ask MLS staff to reset your second step.</p>
    </form>
  );
}
