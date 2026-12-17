"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { MemberFormState } from "@/app/admin-actions";
import { Done, PasswordLinkToPassOn } from "@/components/done";

type Option = { value: string; label: string };

type Props = {
  action: (previous: MemberFormState, formData: FormData) => Promise<MemberFormState>;
  offices: Option[];
  /** The roles this person may add: agents take "Manage members", staff take "Manage staff". */
  roles: readonly ("agent" | "staff")[];
};

/** Adds a member. Once one is added, what happened takes the form's place, until another is to be added. */
export function MemberForm(props: Props) {
  const [round, setRound] = useState(0);
  return <OneMember key={round} {...props} onAgain={() => setRound(round + 1)} />;
}

function OneMember({ action, offices, roles, onAgain }: Props & { onAgain: () => void }) {
  const [state, formAction, pending] = useActionState<MemberFormState, FormData>(action, {});
  const error = (field: string) => state.errors?.[field] && <span className="error block">{state.errors[field]}</span>;
  // After a refusal the form keeps what was typed.
  const kept = (field: string) => state.values?.[field] ?? "";
  if (state.ok)
    return (
      <Done message={state.message!} again="Add another member" onAgain={onAgain}>
        {state.detail && <p>{state.detail}</p>}
        {state.link && (
          <PasswordLinkToPassOn
            link={state.link}
            ifLost={
              <>
                If it is lost, make another on{" "}
                <Link href={`/admin/members/${state.memberKey}`} className="text-brand underline">
                  their page
                </Link>
                .
              </>
            }
          />
        )}
      </Done>
    );
  return (
    <form action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">
          First name
          <input name="firstName" required maxLength={80} defaultValue={kept("firstName")} className="field" />
          {error("firstName")}
        </label>
        <label className="label">
          Last name
          <input name="lastName" required maxLength={80} defaultValue={kept("lastName")} className="field" />
          {error("lastName")}
        </label>
        <label className="label">
          Email
          <input name="email" type="email" required maxLength={254} defaultValue={kept("email")} className="field" />
          {error("email")}
        </label>
        <label className="label">
          Member ID
          <input name="memberId" required maxLength={40} defaultValue={kept("memberId")} className="field" />
          {error("memberId")}
        </label>
        <label className="label">
          Role
          <select name="role" defaultValue={kept("role") || roles[0]} className="field">
            {roles.includes("agent") && <option value="agent">Agent</option>}
            {roles.includes("staff") && <option value="staff">MLS staff</option>}
          </select>
          {error("role")}
        </label>
        <label className="label">
          Office (agents only)
          <select name="officeKey" defaultValue={kept("officeKey")} className="field">
            <option value="">None</option>
            {offices.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {error("officeKey")}
        </label>
        <label className="label">
          Phone (optional)
          <input name="phone" maxLength={40} defaultValue={kept("phone")} className="field" />
        </label>
      </div>
      <button className="btn" disabled={pending}>
        Add member
      </button>
      {state.message && (
        <p role="alert" className="error">
          {state.message}
        </p>
      )}
    </form>
  );
}
