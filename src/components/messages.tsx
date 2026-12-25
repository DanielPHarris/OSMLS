"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { FormState } from "@/app/actions";

/*
 * How OSMLS says what happened. Every screen uses these, so that the same thing
 * always looks the same (tests/messages.test.ts checks):
 *
 *   Something was added or finished   <Done> takes the form's place (ActionForm's `again`)
 *   A change was saved                <Message tone="done">, beside the button
 *   Something was refused             <Message tone="refused">, with <FieldError> at the field
 *   Something needs attention         <Message tone="attention">
 *   Something is shown only once      <ShownOnce>, with a Copy button
 *
 * What saves by itself, as a draft does, says so quietly, and not with these.
 * A form keeps what was typed when it is refused: see use-kept-form.ts.
 */

type Tone = "done" | "refused" | "attention";
const LOOKS: Record<Tone, { box: string; icon: string; mark: React.ReactNode }> = {
  done: { box: "border-green-200 bg-green-50 text-green-950", icon: "text-green-700", mark: <path d="m15 25 6.5 6.5L33.5 18" /> },
  refused: { box: "border-red-200 bg-red-50 text-red-900", icon: "text-red-700", mark: <path d="m17 17 14 14M31 17 17 31" /> },
  attention: { box: "border-amber-300 bg-amber-50 text-amber-950", icon: "text-amber-700", mark: <path d="M24 13v14M24 34v.5" /> },
};

const Icon = ({ tone, className }: { tone: Tone; className: string }) => (
  <svg viewBox="0 0 48 48" className={`shrink-0 ${className} ${LOOKS[tone].icon}`} fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="24" cy="24" r="21" />
    {LOOKS[tone].mark}
  </svg>
);

/**
 * Tells a browser's password manager whose password a form is asking for, where the form does not ask for
 * the address itself. Without it the manager takes the nearest other box for the address, and fills a
 * member's email into a box meant for a code. Not shown, not read out, and not something to tab to.
 */
export function WhosePassword({ email }: { email: string }) {
  return <input type="email" name="username" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />;
}

/** One message. Read out at once when something was refused, and at the next pause otherwise. */
export function Message({ tone, children, className = "", role = tone === "refused" ? "alert" : "status", testId }: { tone: Tone; children: React.ReactNode; className?: string; role?: "alert" | "status" | "note"; testId?: string }) {
  return (
    <div className={`flex w-full items-start gap-2 rounded-md border p-3 text-sm font-normal ${LOOKS[tone].box} ${className}`}>
      <Icon tone={tone} className="size-5" />
      <div role={role} data-testid={testId} className="min-w-0 flex-1 break-words">
        {children}
      </div>
    </div>
  );
}

/** What an action answered: done, or refused and why. `shown` names the fields that say what is wrong with them themselves. */
export function Outcome({ state, shown = [], className }: { state: FormState; shown?: readonly string[]; className?: string }) {
  if (!state.message) return null;
  if (state.ok) return <Message tone="done" className={className}>{state.message}</Message>;
  const elsewhere = Object.entries(state.errors ?? {}).filter(([name]) => !shown.includes(name));
  return (
    <Message tone="refused" className={className}>
      {elsewhere.length > 0 ? [...new Set(elsewhere.map(([, why]) => why))].join(" ") : state.message}
    </Message>
  );
}

/** Which fields of the form around them were refused, for FieldError to show. */
export const Refused = createContext<{ errors: FormState["errors"]; place: (name: string) => () => void } | null>(null);

/** What is wrong with one field, inside its label. */
export function FieldError({ name }: { name: string }) {
  const around = useContext(Refused);
  const place = around?.place;
  useEffect(() => place?.(name), [place, name]);
  const why = around?.errors?.[name];
  return why ? <span className="error block">{why}</span> : null;
}

/** Takes the place of a form that has worked, so that it cannot look as if it were still to be filled in. */
export function Done({ message, again, onAgain, children }: { message: string; /** The button that brings the form back, if it is ever wanted again. */ again?: string; onAgain?: () => void; children?: React.ReactNode }) {
  const said = useRef<HTMLParagraphElement>(null);
  // What was in use is no longer there, so whoever is listening to the page is taken to what replaced it.
  useEffect(() => said.current?.focus({ preventScroll: true }), []);
  return (
    <div className="w-full space-y-4">
      <div className={`flex items-center gap-3 rounded-md border p-4 ${LOOKS.done.box}`}>
        <Icon tone="done" className="size-8" />
        <p ref={said} tabIndex={-1} role="status" className="min-w-0 text-lg font-semibold break-words outline-none">
          {message}
        </p>
      </div>
      {children}
      {again && (
        <button type="button" className="btn-secondary ml-auto flex w-fit" onClick={onAgain}>
          {again}
        </button>
      )}
    </div>
  );
}

/** A whole page's work done: the same, as the page. */
export function PageDone({ title, children }: { title: string; children: React.ReactNode }) {
  const said = useRef<HTMLHeadingElement>(null);
  useEffect(() => said.current?.focus(), []);
  return (
    <div className="space-y-4 text-center" role="status">
      <Icon tone="done" className="mx-auto size-14" />
      <h1 ref={said} tabIndex={-1} className="text-2xl font-semibold outline-none">
        {title}
      </h1>
      {children}
    </div>
  );
}

/** Something that cannot be read again, such as a link or a token: easy to copy, and what to do if it is lost. */
export function ShownOnce({ title, value, copy, testId, children }: { title: string; value: string; copy: string; testId: string; children: React.ReactNode }) {
  const box = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const toClipboard = async () => {
    box.current?.select();
    try {
      // Browsers offer the first only over HTTPS. The second is for an installation being tried without it.
      if (navigator.clipboard) await navigator.clipboard.writeText(value);
      else if (!document.execCommand("copy")) throw new Error();
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className={`w-full space-y-2 rounded-md border p-4 ${LOOKS.attention.box}`}>
      <label className="label block">
        <span className="block text-base font-semibold">{title}</span>
        <input ref={box} readOnly value={value} className="field mt-2 w-full bg-white font-mono text-xs" data-testid={testId} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn" onClick={toClipboard}>
          {copy}
        </button>
        <span aria-live="polite" className="text-sm font-medium">
          {copied === true ? "Copied." : copied === false ? "It could not be copied for you. It is selected above: copy it from there." : ""}
        </span>
      </div>
      <p className="text-sm">{children}</p>
    </div>
  );
}

const Around = createContext<((message: string) => void) | null>(null);
/** For a form that goes when it has worked, such as one in a row it deletes: tells the list around it what happened. */
export const useSayAround = () => useContext(Around);

/** Around a list whose rows can go. What happened to one stays in view at the top of the list after the row has gone. */
export function SaysWhatWent({ children, className }: { children: React.ReactNode; className?: string }) {
  const [said, setSaid] = useState<{ message: string; n: number } | null>(null);
  const [say] = useState(() => (message: string) => setSaid((was) => ({ message, n: (was?.n ?? 0) + 1 })));
  return (
    <Around value={say}>
      <div className={className}>
        {said && (
          <div className="sticky top-2 z-10 mb-3" key={said.n}>
            <Message tone="done">{said.message}</Message>
          </div>
        )}
        {children}
      </div>
    </Around>
  );
}
