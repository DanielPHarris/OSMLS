"use client";

import { useActionState, useEffect, useRef } from "react";
import { forgotPassword, type FormState } from "@/app/actions";
import { FORGOTTEN_LINKS_PER_HOUR, PASSWORD_LINK_HOURS } from "@/lib/rules/local";

/** Asks for a password link by email. What it says afterwards is the same for any address. */
export function ForgotPassword() {
  const [state, action, pending] = useActionState<FormState, FormData>(forgotPassword, {});
  const done = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (state.ok) done.current?.focus();
  }, [state.ok]);

  if (state.ok)
    return (
      <div className="space-y-3" role="status">
        <h1 ref={done} tabIndex={-1} className="text-xl font-semibold outline-none">
          Check your email
        </h1>
        <p>
          If a member signs in with <strong className="break-words">{state.values?.email}</strong>, a link to choose a new password is on its way there. It works once, for {PASSWORD_LINK_HOURS} hours.
        </p>
        <p className="text-sm text-muted">
          Nothing after a few minutes? Look in your spam folder, and check that this is the address you sign in with. At most {FORGOTTEN_LINKS_PER_HOUR} are sent in an hour. MLS staff can help if it does not come.
        </p>
      </div>
    );

  return (
    <>
      <h1 className="text-xl font-semibold">Forgot your password?</h1>
      <p className="text-sm text-muted">Give the email address you sign in with, and you will be sent a link to choose a new password.</p>
      <form action={action} className="space-y-4">
        <label className="label">
          Email
          <input name="email" type="email" required maxLength={254} autoComplete="username" className="field" />
        </label>
        <button className="btn w-full" disabled={pending}>
          {pending ? "Sending…" : "Send me a link"}
        </button>
      </form>
    </>
  );
}
