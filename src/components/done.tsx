"use client";

import { useEffect, useRef, useState } from "react";
import { PASSWORD_LINK_HOURS } from "@/lib/rules/local";

/** The green tick that says something was done. */
export const Tick = ({ className }: { className: string }) => (
  <svg viewBox="0 0 48 48" className={`${className} text-green-700`} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="24" cy="24" r="21" />
    <path d="m15 25 6.5 6.5L33.5 18" />
  </svg>
);

/**
 * What takes a form's place once it has worked, so that it cannot look as if it
 * were still to be filled in. The form comes back when it is asked for.
 */
export function Done({ message, again, onAgain, children }: { message: string; again: string; onAgain: () => void; children?: React.ReactNode }) {
  const said = useRef<HTMLParagraphElement>(null);
  // What was in use is no longer there, so whoever is listening to the page is taken to what replaced it.
  useEffect(() => said.current?.focus(), []);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-md border border-green-200 bg-green-50 p-4">
        <Tick className="size-8 shrink-0" />
        <p ref={said} tabIndex={-1} role="status" className="text-lg font-semibold outline-none">
          {message}
        </p>
      </div>
      {children}
      <button type="button" className="btn-secondary" onClick={onAgain}>
        {again}
      </button>
    </div>
  );
}

/** A member's password link, to be passed on by hand. It is shown once. */
export function PasswordLinkToPassOn({ link, ifLost }: { link: string; ifLost: React.ReactNode }) {
  const box = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    box.current?.select();
    try {
      // Browsers offer the first only over HTTPS. The second is for an installation being tried without it.
      if (navigator.clipboard) await navigator.clipboard.writeText(link);
      else if (!document.execCommand("copy")) throw new Error();
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-4">
      <label className="label block">
        <span className="block text-base font-semibold">Give them this link to choose their password</span>
        <input ref={box} readOnly value={link} className="field mt-2 w-full bg-white font-mono text-xs" data-testid="password-link" onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn" onClick={copy}>
          Copy link
        </button>
        <span role="status" className="text-sm font-medium">
          {copied === true ? "Copied." : copied === false ? "It could not be copied for you. It is selected above: copy it from there." : ""}
        </span>
      </div>
      <p className="text-sm">It is shown only this once, and works once, for {PASSWORD_LINK_HOURS} hours. {ifLost}</p>
    </div>
  );
}
