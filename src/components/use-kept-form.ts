import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import type { FormState } from "@/app/actions";

/**
 * Puts a form back to its starting values. React gives an input its new starting
 * value when what is saved changes, but not a drop-down, which would go back to
 * the choice before the one just saved. So a saved choice is kept, unless the
 * drop-down began at "Choose…", which cannot itself be chosen.
 */
function startAgain(form: HTMLFormElement | null, saved: boolean) {
  if (!form) return;
  const choices = [...form.elements].filter((e) => e instanceof HTMLSelectElement && ![...e.options].find((o) => o.defaultSelected)?.disabled) as HTMLSelectElement[];
  if (saved) for (const choice of choices) for (const option of choice.options) option.defaultSelected = option.selected;
  form.reset();
}

/**
 * A form's action, for a form that keeps what was typed when it is refused.
 * Left to itself, React empties a form whichever way its action went. Here it
 * is put back to its starting values only once it has worked, or when the
 * action says that what was typed was typed over something since changed.
 *
 * While it is being sent nothing in it can be changed. Otherwise a change made
 * in that moment would be on the screen when it says "saved", and not be saved.
 *
 * Not for passwords, which are meant to be typed again.
 */
export function useKeptForm<S extends FormState>(action: (previous: S, data: FormData) => Promise<S>) {
  const [state, send, pending] = useActionState<S, FormData>(action as (previous: Awaited<S>, data: FormData) => Promise<S>, {} as Awaited<S>);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok || state.startOver) startAgain(form.current, !state.startOver);
  }, [state]);
  // A form that cannot be used loses the keyboard's place in it, so it is given back.
  const place = useRef<Element | null>(null);
  useEffect(() => {
    if (pending) return;
    if (place.current?.isConnected && document.activeElement === document.body) (place.current as HTMLElement).focus({ preventScroll: true });
    place.current = null;
  }, [pending]);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Pressed twice, it is sent once.
    if (pending) return;
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    place.current = document.activeElement;
    startTransition(() => send(data));
  };
  return { state, pending, form: { ref: form, action: send, onSubmit, inert: pending } };
}
