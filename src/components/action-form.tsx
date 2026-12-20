"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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

const NONE: readonly string[] = [];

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
  // What was refused may be said far from the button that was pressed, on a long form. It is brought into view.
  useEffect(() => {
    if (state.ok || !state.message) return;
    form.ref.current?.querySelector("[role=alert], .error")?.scrollIntoView?.({ block: "nearest" });
  }, [state, form.ref]);
  const [placed, setPlaced] = useState<string[]>([]);
  const place = useCallback((name: string) => {
    setPlaced((now) => [...now, name]);
    return () => setPlaced((now) => now.filter((n) => n !== name));
  }, []);
  // What was wrong with a field stops being said once the field is changed: it is no longer known to be wrong, and a
  // message left beside a corrected answer reads as the answer not having been taken. It is said again, if it still
  // holds, when the form is next sent.
  const [corrected, setCorrected] = useState<{ of: FormState; names: readonly string[] }>({ of: state, names: [] });
  const names = useMemo(() => (corrected.of === state ? corrected.names : NONE), [corrected, state]);
  const correcting = (event: React.FormEvent<HTMLFormElement>) => {
    const name = (event.target as HTMLInputElement).name;
    if (name && state.errors?.[name] && !names.includes(name)) setCorrected({ of: state, names: [...names, name] });
  };
  const standing = useMemo(() => {
    if (state.ok || !state.errors) return state;
    const errors = Object.fromEntries(Object.entries(state.errors).filter(([name]) => !names.includes(name)));
    // Every field it complained of has been changed: nothing is left to say until it is sent again.
    return Object.keys(state.errors).length > 0 && Object.keys(errors).length === 0 ? ({} as FormState) : { ...state, errors };
  }, [state, names]);
  const refused = useMemo(() => ({ errors: standing.ok ? undefined : standing.errors, place }), [standing, place]);
  if ((again || once) && state.ok) return <Done message={state.message!} again={again} onAgain={onAgain} />;
  return (
    <form {...form} className={className} id={id} onChange={correcting}>
      <Refused value={refused}>{children}</Refused>
      <Outcome state={standing} shown={placed} />
    </form>
  );
}
