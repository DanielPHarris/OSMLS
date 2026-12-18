"use client";

import { useCallback, useMemo, useState } from "react";
import type { FormState } from "@/app/actions";
import { Done, Outcome, Refused, useSayAround } from "./messages";
import { useKeptForm } from "./use-kept-form";

type Props = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  children: React.ReactNode;
  className?: string;
  /** Lets inputs elsewhere on the page belong to this form through their "form" attribute. */
  id?: string;
  /** For a form that adds something: once it has, what happened takes its place, with this button to bring it back. */
  again?: string;
  /** For something done once and for all: what happened takes the form's place for good. */
  once?: boolean;
  /** The form goes when it has worked, so what happened is said by the SaysWhatWent around it. */
  goes?: boolean;
};

/**
 * A form that runs a server action and shows what it says back. The action does
 * its own checks; this only displays the outcome. A field that can be refused
 * has a FieldError in its label.
 */
export function ActionForm(props: Props) {
  const [round, setRound] = useState(0);
  return <OneForm key={round} {...props} onAgain={() => setRound(round + 1)} />;
}

function OneForm({ action, children, className, id, again, once, goes, onAgain }: Props & { onAgain: () => void }) {
  const say = useSayAround();
  const { state, form } = useKeptForm<FormState>(
    goes && say
      ? async (previous, data) => {
          const answer = await action(previous, data);
          if (!answer?.ok) return answer;
          say(answer.message!);
          return { ok: true };
        }
      : action,
  );
  const [placed, setPlaced] = useState<string[]>([]);
  const place = useCallback((name: string) => {
    setPlaced((now) => [...now, name]);
    return () => setPlaced((now) => now.filter((n) => n !== name));
  }, []);
  const refused = useMemo(() => ({ errors: state.ok ? undefined : state.errors, place }), [state, place]);
  if ((again || once) && state.ok) return <Done message={state.message!} again={again} onAgain={onAgain} />;
  return (
    <form {...form} className={className} id={id}>
      <Refused value={refused}>{children}</Refused>
      <Outcome state={state} shown={placed} />
    </form>
  );
}
