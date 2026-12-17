"use client";

import { useActionState } from "react";
import type { MemberFormState } from "@/app/admin-actions";
import { PasswordLinkToPassOn } from "@/components/done";

/** Sends a member a new password link. If it could not be emailed, it is shown here once. */
export function PasswordLinkButton({ action, emailed }: { action: () => Promise<MemberFormState>; emailed: boolean }) {
  const [state, formAction, pending] = useActionState<MemberFormState, FormData>(action, {});
  return (
    <form action={formAction} className="space-y-2">
      <button className="btn-secondary" disabled={pending}>
        {emailed ? "Send a new password link" : "Make a new password link"}
      </button>
      {state.message && (
        <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-sm text-green-800" : "error"}>
          {state.message}
        </p>
      )}
      {state.link && (
        <PasswordLinkToPassOn key={state.link} link={state.link} ifLost="If it is lost, make another here." />
      )}
    </form>
  );
}
