"use client";

import { useActionState } from "react";
import { Outcome, useSayAround } from "@/components/messages";
import { deleteDraftAction } from "@/app/draft-actions";
import type { FormState } from "@/app/actions";

export function DeleteDraft({ draftKey, what }: { draftKey: string; what: string }) {
  const say = useSayAround();
  const [state, action, pending] = useActionState<FormState>(async () => {
    const answer = await deleteDraftAction(draftKey);
    if (answer.ok) say?.(`Deleted ${what}.`);
    return answer;
  }, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(`Delete ${what}? This cannot be undone.`)) e.preventDefault();
      }}
    >
      <button className="btn-secondary" disabled={pending} aria-label={`Delete ${what}`}>
        {pending ? "Deleting…" : "Delete"}
      </button>
      <Outcome state={state} className="mt-2" />
    </form>
  );
}
