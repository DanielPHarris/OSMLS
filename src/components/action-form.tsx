"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/app/actions";
import { Done } from "@/components/done";

type Props = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  children: React.ReactNode;
  className?: string;
  /** Lets inputs elsewhere on the page belong to this form through their "form" attribute. */
  id?: string;
  /** For a form that adds something: once it has, what happened takes its place, with this button to bring it back. */
  again?: string;
};

/**
 * A form that runs a server action and shows what it says back. The action does
 * its own checks; this only displays the outcome.
 */
export function ActionForm(props: Props) {
  const [round, setRound] = useState(0);
  return <OneForm key={round} {...props} onAgain={() => setRound(round + 1)} />;
}

function OneForm({ action, children, className, id, again, onAgain }: Props & { onAgain: () => void }) {
  const [state, formAction] = useActionState<FormState, FormData>(action, {});
  const detail = Object.values(state.errors ?? {})[0];
  if (again && state.ok) return <Done message={state.message!} again={again} onAgain={onAgain} />;
  return (
    <form action={formAction} className={className} id={id}>
      {children}
      {state.message && (
        <p role={state.errors || !state.ok ? "alert" : "status"} className={state.ok ? "mt-1 w-full text-sm text-green-800" : "error w-full"}>
          {state.ok ? state.message : (detail ?? state.message)}
        </p>
      )}
    </form>
  );
}
