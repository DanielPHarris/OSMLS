"use client";

import { useActionState } from "react";
import { forgetDevices, type FormState } from "@/app/actions";
import { Outcome } from "@/components/messages";

/** A member has every device they trusted forgotten, for instance after losing a laptop. */
export function ForgetDevices() {
  const [state, action, pending] = useActionState<FormState, FormData>(forgetDevices, {});
  return (
    <form action={action} className="space-y-2" data-testid="forget-devices">
      <p className="text-sm text-muted">
        A device you ticked &ldquo;Trust this device&rdquo; on signs in with your password alone, until 30 days after you last entered a code. Then it asks for a code once, and carries on. Lost one, or
        ticked it somewhere you should not have? Forget them all: each is asked for a code again.
      </p>
      <Outcome state={state} />
      <button className="btn-secondary" disabled={pending}>
        {pending ? "Forgetting…" : "Forget every trusted device"}
      </button>
    </form>
  );
}
