"use client";

import { useActionState } from "react";
import type { MemberFormState } from "@/app/admin-actions";
import { Outcome, ShownOnce } from "@/components/messages";
import { PASSWORD_LINK_HOURS } from "@/lib/rules/local";

/** A member's password link, to be passed on by hand. */
export const PasswordLinkToPassOn = ({ link, ifLost }: { link: string; ifLost: React.ReactNode }) => (
  <ShownOnce title="Give them this link to choose their password" value={link} copy="Copy link" testId="password-link">
    It is shown only this once, and works once, for {PASSWORD_LINK_HOURS} hours. {ifLost}
  </ShownOnce>
);

/** Sends a member a new password link. If it could not be emailed, it is shown here once. */
export function PasswordLinkButton({ action, emailed }: { action: () => Promise<MemberFormState>; emailed: boolean }) {
  const [state, formAction, pending] = useActionState<MemberFormState, FormData>(action, {});
  return (
    <form action={formAction} className="space-y-2">
      <button className="btn-secondary" disabled={pending}>
        {emailed ? "Send a new password link" : "Make a new password link"}
      </button>
      <Outcome state={state} />
      {state.link && <PasswordLinkToPassOn key={state.link} link={state.link} ifLost="If it is lost, make another here." />}
    </form>
  );
}
