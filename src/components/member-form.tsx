"use client";

import Link from "next/link";
import { useState } from "react";
import type { MemberFormState } from "@/app/admin-actions";
import { Done, Outcome } from "@/components/messages";
import { PasswordLinkToPassOn } from "@/components/password-link-button";
import { useKeptForm } from "@/components/use-kept-form";

type Option = { value: string; label: string };

type Props = {
  action: (previous: MemberFormState, formData: FormData) => Promise<MemberFormState>;
  offices: Option[];
  /** The roles this person may add: agents take "Manage members", staff take "Manage staff". */
  roles: readonly ("agent" | "brokerage" | "staff")[];
};

/** Adds a member. Once one is added, what happened takes the form's place, until another is to be added. */
export function MemberForm(props: Props) {
  const [round, setRound] = useState(0);
  return <OneMember key={round} {...props} onAgain={() => setRound(round + 1)} />;
}

function OneMember({ action, offices, roles, onAgain }: Props & { onAgain: () => void }) {
  const { state, form, pending } = useKeptForm<MemberFormState>(action);
  const error = (field: string) => state.errors?.[field] && <span className="error block">{state.errors[field]}</span>;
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
    <form {...form} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">
          First name
          <input name="firstName" required maxLength={80} className="field" />
          {error("firstName")}
        </label>
        <label className="label">
          Last name
          <input name="lastName" required maxLength={80} className="field" />
          {error("lastName")}
        </label>
        <label className="label">
          Email
          <input name="email" type="email" required maxLength={254} className="field" />
          {error("email")}
        </label>
        <label className="label">
          Member ID
          <input name="memberId" required maxLength={40} className="field" />
          {error("memberId")}
        </label>
        <label className="label">
          Role
          <select name="role" defaultValue={roles[0]} className="field">
            {roles.includes("agent") && <option value="agent">Agent</option>}
            {roles.includes("brokerage") && <option value="brokerage">Brokerage staff</option>}
            {roles.includes("staff") && <option value="staff">MLS staff</option>}
          </select>
          {error("role")}
        </label>
        <label className="label">
          Office (agents and brokerage staff)
          <select name="officeKey" defaultValue="" className="field">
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
          <input name="phone" maxLength={40} className="field" />
        </label>
      </div>
      <button className="btn" disabled={pending}>
        Add member
      </button>
      <Outcome state={state} shown={Object.keys(state.errors ?? {})} />
    </form>
  );
}
