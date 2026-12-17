"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { publishDraftAction } from "@/app/draft-actions";

const MEANS: Record<string, string> = {
  Active: "On the market now.",
  "Coming Soon": "Members can see it, but it is not on the market yet.",
};

/** The one place a draft is published. `seal` stands for what this page showed. */
export function PublishDraft({ draftKey, seal, statuses, left }: { draftKey: string; seal: string; statuses: readonly string[]; left: number }) {
  const router = useRouter();
  // Chosen each time, never assumed.
  const [status, setStatus] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [published, setPublished] = useState(false);
  const [pending, start] = useTransition();
  const busy = pending || published;

  const publish = () => {
    if (busy || !status || left > 0) return;
    setMessage(null);
    start(async () => {
      try {
        const answer = await publishDraftAction(draftKey, seal, status);
        if (answer.listingKey) {
          setPublished(true);
          // In place of this page, so that Back does not come here again.
          router.replace(`/listings/${answer.listingKey}?notice=published`);
        } else {
          setMessage(answer.message ?? "It was not published.");
          // To be chosen again, having looked again.
          setStatus("");
        }
      } catch {
        setMessage("The connection was lost, so this may or may not be published. Try again: it will not be published twice.");
      }
    });
  };

  return (
    <section className="card" aria-labelledby="publish-heading">
      <h2 id="publish-heading" className="text-base font-semibold">
        Publish
      </h2>
      <p className="mt-1 text-sm">Other members can see this listing as soon as you publish it.</p>
      <fieldset className="mt-3 grid gap-3 sm:grid-cols-2" disabled={busy}>
        <legend className="sr-only">Publish as</legend>
        {statuses.map((s) => (
          <label key={s} className={`flex cursor-pointer gap-3 rounded-md border p-3 ${status === s ? "border-brand bg-tint" : "border-line"}`}>
            <input type="radio" name="status" value={s} checked={status === s} onChange={() => setStatus(s)} className="mt-1" />
            <span>
              <span className="font-semibold">{s}</span>
              <span className="block text-sm text-muted">{MEANS[s]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="mt-3 text-sm text-muted">Time in a draft never counts toward days on market. Once it is published, your MLS&apos;s rules apply.</p>
      {message && (
        <p role="alert" className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      )}
      <button type="button" className="btn mt-4" disabled={busy || !status || left > 0} onClick={publish}>
        {busy ? "Publishing…" : left > 0 ? `Finish ${left} ${left === 1 ? "thing" : "things"} to publish` : status ? `Publish as ${status}` : `Choose ${statuses.join(" or ")}`}
      </button>
    </section>
  );
}
