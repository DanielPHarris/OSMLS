"use client";

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { fairHousingReminders, type RemarksReader } from "@/lib/fair-housing";
import type { ReadingAnswer } from "@/lib/fair-housing-ai";
import { Message } from "./messages";

/** Said under the remarks box wherever the reminders are on. */
export const FAIR_HOUSING_ADVICE = "Describe the property, not the people who might live there.";

/** Said with it where an AI service reads the box, and there before anything is sent. */
export const aiReadingNotice = (provider: string) =>
  `Your MLS has an AI service (${provider}) read what is typed in the public remarks box, as it is typed, to give these reminders. That includes remarks not yet saved or published. Nothing else about the listing is sent.`;

/** How long the writer must pause before the AI is asked. */
const PAUSE_MS = 1000;

type Read = { text: string; answer: ReadingAnswer };

/**
 * The AI's reading of remarks as they are written: asked a moment after the
 * writer pauses, and only when the words have changed. Remarks that were
 * already there when the page opened are not sent until they are changed. An
 * answer for words that have since changed is dropped. Anything that goes
 * wrong on the way is the built-in rules' turn. The page says which provider
 * the writer was told about and whose remarks these are: a server since given
 * another provider sends nothing from this page.
 */
function useAiReading(remarks: string, ai: { provider: string; listing: string | null } | null): { read: Read | null; untouched: boolean } {
  const [opened] = useState(remarks);
  const [read, setRead] = useState<Read | null>(null);
  const asked = read?.text;
  const untouched = read === null && remarks === opened;
  const [on, provider, listing] = [ai !== null, ai?.provider, ai?.listing ?? null];
  useEffect(() => {
    if (!on || !remarks.trim() || remarks === asked || untouched) return;
    const given = new AbortController();
    const waited = setTimeout(async () => {
      let answer: ReadingAnswer = { reader: "rules" };
      try {
        const response = await fetch("/fair-housing/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ remarks, provider, listing }), signal: given.signal });
        if (response.ok) answer = (await response.json()) as ReadingAnswer;
      } catch {
        // Given up on because the words changed, or the connection failed: either way the rules answer below.
      }
      if (!given.signal.aborted) setRead({ text: remarks, answer });
    }, PAUSE_MS);
    return () => {
      clearTimeout(waited);
      given.abort();
    };
  }, [remarks, asked, untouched, on, provider, listing]);
  return { read, untouched };
}

const REPLY = "You can change the wording, or leave it as written and save.";

/**
 * Under the remarks box, as they are written: wording that describes who
 * should live in a home, in the writer's own words, with why it may matter.
 * Advice only. Nothing is stopped, and nothing here is kept.
 *
 * Read by the built-in rules, here in the browser, where nothing is sent
 * anywhere; or, where the MLS has chosen it, by its AI provider, with the
 * rules answering whenever the provider does not.
 */
export function FairHousingReminders({ remarks, reader }: { remarks: string; reader: RemarksReader }) {
  // Read a moment after the typing, so that the typing itself is never held up.
  const settled = useDeferredValue(remarks);
  const { read, untouched } = useAiReading(remarks, reader.reader === "ai" ? reader : null);
  // The rules read where they are the MLS's reader, where the AI last could not answer, and what was there before anyone typed.
  const byRules = reader.reader === "rules" || untouched || read?.answer.reader === "rules";
  const fromRules = useMemo(() => (byRules ? fairHousingReminders(settled) : []), [byRules, settled]);
  // The AI points out one wording at a time. It stays while the words it quoted are still there, and goes when they go.
  const fromAi = !byRules && read?.answer.reader === "ai" && read.answer.reminder && remarks.includes(read.answer.reminder.phrase) ? [read.answer.reminder] : [];
  const reminders = byRules ? fromRules.map((r) => ({ key: `${r.start}-${r.end}`, message: r.message })) : fromAi.map((r) => ({ key: r.phrase, message: r.message }));
  if (reminders.length === 0) return null;
  return (
    <Message tone="attention" className="mt-2" testId="fair-housing-reminders">
      <p className="font-semibold">Fair housing {reminders.length === 1 ? "reminder" : "reminders"}</p>
      {/* One reminder and what to do about it read as one paragraph, so the lines break only where the width does. */}
      {reminders.length === 1 ? (
        <p className="mt-1">
          {reminders[0].message} {REPLY}
        </p>
      ) : (
        <>
          <ul className="mt-1 space-y-1">
            {reminders.map((r) => (
              <li key={r.key}>{r.message}</li>
            ))}
          </ul>
          <p className="mt-1">{REPLY}</p>
        </>
      )}
    </Message>
  );
}
