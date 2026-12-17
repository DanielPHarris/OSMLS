"use client";

import { useActionState } from "react";
import { deleteDraftAction } from "@/app/draft-actions";
import type { FormState } from "@/app/actions";

export function DeleteDraft({ draftKey, what }: { draftKey: string; what: string }) {
  const [state, action, pending] = useActionState<FormState>(() => deleteDraftAction(draftKey), {});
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
      {state.message && <p className="error">{state.message}</p>}
    </form>
  );
}
