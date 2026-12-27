import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "@/app/actions";
import { Message } from "@/components/messages";
import { PasskeyAsSecondStep } from "@/components/passkey";
import { SecondStepSetUp } from "@/components/second-step-set-up";
import { getMemberSettingUp } from "@/lib/session";

/*
 * Setting up an authenticator for the second step at sign-in. It is also the one page open to a
 * member who must set one up before anything else: because this MLS asks it of them, because staff
 * reset theirs, or because they began replacing theirs and have not finished.
 *
 * Someone who owes a second step and has none is offered the easy one first: their face or
 * fingerprint, which is a second step in itself (src/lib/passkeys.ts). The authenticator app is
 * the other way, below it. Someone part-way through replacing an authenticator finishes that.
 */

export const metadata: Metadata = { title: "Two-step sign-in" };

export default async function SecondStepPage() {
  const { current, mustSetUpSecondStep, hasSecondStep, hasPasskey } = await getMemberSettingUp();
  const offerPasskey = mustSetUpSecondStep && !hasSecondStep && !hasPasskey;
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl font-semibold">Two-step sign-in</h1>
      <p className="text-sm text-muted">
        {offerPasskey
          ? "A second step when you sign in, so that someone who learns your password still cannot get in. Your face or fingerprint is one. A code from an authenticator app is the other."
          : "With it on, signing in takes your password and then a six-digit code from an authenticator app on your phone. Someone who learns your password still cannot get in."}
      </p>
      {mustSetUpSecondStep && (
        <Message tone="attention" testId="must-set-up-second-step">
          <p className="font-medium">Set up two-step sign-in to carry on.</p>
          <p className="mt-1">Your account needs it before anything else can be opened.{offerPasskey && " Choose one of the two ways below."}</p>
        </Message>
      )}
      {offerPasskey && <PasskeyAsSecondStep />}
      {offerPasskey && <h2 className="pt-2 text-sm font-semibold text-muted">Or use an authenticator app</h2>}
      <section className="card space-y-3" data-testid="second-step-set-up">
        <SecondStepSetUp replacing={hasSecondStep} email={current.MemberEmail} />
      </section>
      {mustSetUpSecondStep ? (
        <form action={signOut} className="flex justify-end">
          <button className="btn-secondary">Sign out</button>
        </form>
      ) : (
        <p className="text-sm">
          <Link href="/account" className="text-brand underline">
            Back to your account
          </Link>
        </p>
      )}
    </div>
  );
}
