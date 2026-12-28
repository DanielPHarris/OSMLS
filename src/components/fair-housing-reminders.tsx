"use client";

import { useDeferredValue, useMemo } from "react";
import { fairHousingReminders } from "@/lib/fair-housing";
import { Message } from "./messages";

/** Said under the remarks box wherever the reminders are on. */
export const FAIR_HOUSING_ADVICE = "Describe the property, not the people who might live there.";

/**
 * Under the remarks box, as they are written: each wording a rule covers, in
 * the writer's own words, with why it may matter. Advice only. Nothing is
 * stopped, and nothing here is kept or sent anywhere.
 */
export function FairHousingReminders({ remarks }: { remarks: string }) {
  // Read a moment after the typing, so that the typing itself is never held up.
  const settled = useDeferredValue(remarks);
  const reminders = useMemo(() => fairHousingReminders(settled), [settled]);
  if (reminders.length === 0) return null;
  return (
    <Message tone="attention" className="mt-2" testId="fair-housing-reminders">
      <p className="font-semibold">Fair housing {reminders.length === 1 ? "reminder" : "reminders"}</p>
      <ul className="mt-1 space-y-1">
        {reminders.map((r) => (
          <li key={`${r.start}-${r.end}`}>{r.message}</li>
        ))}
      </ul>
      <p className="mt-1">You can change the wording, or leave it as written and save.</p>
    </Message>
  );
}
