"use client";

import { useState } from "react";
import type { DataConsumerFormState } from "@/app/admin-actions";
import { Done, Outcome, ShownOnce } from "@/components/messages";
import { useKeptForm } from "@/components/use-kept-form";

type Props = {
  action: (previous: DataConsumerFormState, formData: FormData) => Promise<DataConsumerFormState>;
  feeds: { name: string; label: string }[];
};

/** Makes a data consumer. Its bearer token is shown here once, and cannot be read again. */
export function DataConsumerForm(props: Props) {
  const [round, setRound] = useState(0);
  return <OneConsumer key={round} {...props} onAgain={() => setRound(round + 1)} />;
}

function OneConsumer({ action, feeds, onAgain }: Props & { onAgain: () => void }) {
  const { state, form, pending } = useKeptForm<DataConsumerFormState>(action);
  const error = (field: string) => state.errors?.[field] && <span className="error block">{state.errors[field]}</span>;
  if (state.ok)
    return (
      <Done message={state.message!} again="Add another data consumer" onAgain={onAgain}>
        <ShownOnce title="Give them this bearer token, with which their system reads the feed" value={state.token!} copy="Copy token" testId="bearer-token">
          It is shown only this once, and is not stored. If it is lost, revoke this data consumer and add it again.
        </ShownOnce>
      </Done>
    );
  return (
    <form {...form} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">
          Name of the system or company
          <input name="name" required maxLength={120} className="field" />
          {error("name")}
        </label>
        <label className="label">
          Feed
          <select name="feed" required defaultValue="" className="field">
            <option value="" disabled>
              Choose what it may read
            </option>
            {feeds.map((f) => (
              <option key={f.name} value={f.name}>
                {f.label}
              </option>
            ))}
          </select>
          {error("feed")}
        </label>
        <label className="label">
          Expires after (days, optional)
          <input name="expiresInDays" type="number" min={1} max={3650} step={1} className="field" />
          {error("expiresInDays")}
        </label>
      </div>
      <button className="btn" disabled={pending}>
        Add data consumer
      </button>
      <Outcome state={state} shown={Object.keys(state.errors ?? {})} />
    </form>
  );
}
