"use client";

import Link from "next/link";
import { Outcome } from "@/components/messages";
import { useActionState } from "react";
import { signIn, type FormState } from "@/app/actions";

export function SignInForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(signIn, {});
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
