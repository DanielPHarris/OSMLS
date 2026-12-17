"use client";

import { useEffect, useRef } from "react";

/**
 * Asks before a page with something unsaved is left: by closing it, by a link,
 * or by a form that goes elsewhere, which is any form not `inside`. `message` is
 * null while nothing is.
 *
 * `finish`, if given, is tried first: if it can save what is waiting, the member
 * goes on and is asked nothing.
 */
export function useLeaveGuard(message: string | null, inside: React.RefObject<HTMLElement | null>, finish?: () => Promise<boolean>) {
  const finishing = useRef(finish);
  useEffect(() => {
    finishing.current = finish;
  });
  useEffect(() => {
    if (!message) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    let allowed: Event["target"] = null;
    const leaving = (e: Event) => {
      const target = e.target as HTMLElement;
      // Another guard has kept them here, this one has let them go, or the page stays open behind what they opened.
      if (e.defaultPrevented || allowed === target) return;
      if (e instanceof MouseEvent && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
      if (e.type === "submit" ? inside.current?.contains(target) : !target.closest("a[href]")) return;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (!finishing.current) {
        if (!window.confirm(message)) stop();
        return;
      }
      stop();
      void finishing.current().then((saved) => {
        if (!saved && !window.confirm(message)) return;
        // What they did, done again, and let through this time.
        allowed = target;
        if (e.type === "submit") (target as HTMLFormElement).requestSubmit((e as SubmitEvent).submitter);
        else target.click();
        allowed = null;
      });
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", leaving, true);
    document.addEventListener("submit", leaving, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", leaving, true);
      document.removeEventListener("submit", leaving, true);
    };
  }, [message, inside]);
}
