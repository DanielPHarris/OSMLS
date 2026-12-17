"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import type { FormState } from "@/app/actions";
import { setPasswordAction } from "@/app/admin-actions";
import { MIN_PASSWORD_LENGTH } from "@/lib/rules/local";

/** Choosing a password through a link. Once it is done the boxes are gone, so that it cannot look as if it were not. */
export function SetPassword({ token }: { token: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(setPasswordAction.bind(null, token), {});
  const done = useRef<HTMLHeadingElement>(null);
  // What was in use is no longer there, so whoever is listening to the page is taken to what replaced it.
  useEffect(() => {
    if (state.ok) done.current?.focus();
  }, [state.ok]);

  if (state.ok)
    return (
      <div className="space-y-4 text-center" role="status">
        <svg viewBox="0 0 48 48" className="mx-auto size-14 text-green-700" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="24" cy="24" r="21" />
          <path d="m15 25 6.5 6.5L33.5 18" />
        </svg>
        <h1 ref={done} tabIndex={-1} className="text-2xl font-semibold outline-none">
          Your password is set
        </h1>
        <p>You can sign in with it now.</p>
        <Link href="/sign-in" className="btn w-full !py-3 !text-base">
          Sign in
        </Link>
      </div>
    );

  return (
    <>
      <h1 className="text-2xl font-semibold">Set your password</h1>
      <p className="text-sm text-muted">At least {MIN_PASSWORD_LENGTH} characters. This link works once.</p>
      {state.message && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          {Object.values(state.errors ?? {})[0] ?? state.message}
        </p>
      )}
      <form action={action} className="space-y-3">
        <label className="label block">
          New password
          <input name="password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" className="field w-full" />
        </label>
        <label className="label block">
          New password again
          <input name="confirm" type="password" required autoComplete="new-password" className="field w-full" />
        </label>
        <button className="btn" disabled={pending}>
          {pending ? "Setting your password…" : "Set password"}
        </button>
      </form>
      <p className="text-sm text-muted">
        Already set it?{" "}
        <Link href="/sign-in" className="text-brand underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
