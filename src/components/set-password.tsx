"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { FormState } from "@/app/actions";
import { setPasswordAction } from "@/app/admin-actions";
import { Outcome, PageDone } from "@/components/messages";
import { MIN_PASSWORD_LENGTH } from "@/lib/rules/local";

/** Choosing a password through a link. Once it is done the boxes are gone, so that it cannot look as if it were not. */
export function SetPassword({ token }: { token: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(setPasswordAction.bind(null, token), {});
  if (state.ok)
    return (
      <PageDone title="Your password is set">
        <p>You can sign in with it now.</p>
        <Link href="/sign-in" className="btn w-full !py-3 !text-base">
          Sign in
        </Link>
      </PageDone>
    );

  return (
    <>
      <h1 className="text-2xl font-semibold">Set your password</h1>
      <p className="text-sm text-muted">At least {MIN_PASSWORD_LENGTH} characters. This link works once. If someone else may know your old password, choose a different one.</p>
      <Outcome state={state} />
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
