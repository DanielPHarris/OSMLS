"use client";

import type { MouseEvent, ReactNode } from "react";

/**
 * The results list. Ticks live only on the page, so a link in the list that
 * leaves it asks first while any are waiting to be added to a collection.
 */
export function TickGuard({ children }: { children: ReactNode }) {
  const check = (event: MouseEvent<HTMLElement>) => {
    const link = (event.target as Element).closest("a");
    // Opened in another tab, this page stays as it is. The bar for ticked listings is where they are dealt with.
    if (!link || link.closest(".ticked") || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const ticked = event.currentTarget.querySelectorAll('input[name="listing"]:checked').length;
    if (ticked === 0) return;
    const what = ticked === 1 ? "1 listing that is" : `${ticked} listings that are`;
    if (!window.confirm(`You have ticked ${what} not in a collection yet. Leave this page and lose the ${ticked === 1 ? "tick" : "ticks"}?`)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  return (
    <section aria-label="Results" className="results" onClickCapture={check}>
      {children}
    </section>
  );
}
