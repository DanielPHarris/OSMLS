"use client";

import { useActionState } from "react";
import { beginSecondStep, proveSecondStep, type FormState } from "@/app/actions";
import { Message, Outcome, WhosePassword } from "@/components/messages";

/**
 * Setting up an authenticator: the member's password, then what to put into the app and the
 * recovery codes to save, then a code from the app to prove it. What is shown in the middle is
 * shown once: it cannot be fetched again.
 */
export function SecondStepSetUp({ replacing, email }: { replacing: boolean; email: string }) {
  const [begun, begin, beginning] = useActionState<FormState, FormData>(beginSecondStep, {});
  if (!begun.setUp)
    return (
      <form action={begin} className="space-y-3" data-testid="second-step-begin">
        {replacing && (
          <Message tone="attention" role="note">
            Starting this cancels your present authenticator and recovery codes at once. Have your phone ready and finish it now: if you leave it
            half done, MLS staff will have to reset it before you can sign in again.
          </Message>
        )}
        <Outcome state={begun} />
        <WhosePassword email={email} />
        <label className="label block">
          Your password
          <input name="password" type="password" required autoComplete="current-password" className="field w-full" />
        </label>
        {replacing && (
          <label className="label block">
            A current code from your authenticator, or one of your recovery codes
            <input name="proof" required autoComplete="one-time-code" className="field w-full font-mono tracking-widest" aria-invalid={!!begun.errors?.proof} />
            <span className="mt-1 block text-sm font-normal text-muted">Have neither? Ask MLS staff to reset your second step.</span>
          </label>
        )}
        <div className="flex justify-end">
          <button className="btn" disabled={beginning}>
            {beginning ? "Starting…" : replacing ? "Set up a new authenticator" : "Set up two-step sign-in"}
          </button>
        </div>
      </form>
    );
  return <Prove setUp={begun.setUp} />;
}

function Prove({ setUp }: { setUp: NonNullable<FormState["setUp"]> }) {
  const [state, prove, proving] = useActionState<FormState, FormData>(proveSecondStep.bind(null, setUp), {});
  return (
    <div className="space-y-4" data-testid="second-step-prove">
      <ol className="list-decimal space-y-4 pl-5 text-sm">
        <li>
          <p className="font-medium">Add OSMLS to an authenticator app on your phone.</p>
          <p className="mt-1">In the app, choose to add an account, and scan this code:</p>
          <p className="mt-1 text-muted">
            <strong className="font-medium">On an iPhone</strong> you need no app: point the Camera at the code. Passwords opens and says
            &ldquo;Choose a password to add this verification code&rdquo;. Choose the password you saved for this site. If it is not in the list, tap
            <strong className="font-medium"> +</strong> at the top to add it. Your iPhone then shows the code under that password, and can fill it
            in for you.
          </p>
          {/* Drawn by this installation and sent with this page alone. It is not an address anything else can fetch. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(setUp.qr)}`}
            alt="A QR code that sets OSMLS up in your authenticator app"
            width={220}
            height={220}
            className="mt-2 rounded-md border border-line bg-white p-2"
            data-testid="second-step-qr"
          />
          <p className="mt-3">Cannot scan it? Choose to enter a setup key in the app, and type this:</p>
          <p className="mt-2 break-all rounded-md border border-line bg-white p-3 font-mono text-base tracking-wider" data-testid="second-step-key">
            {setUp.key}
          </p>
          <p className="mt-2 text-muted">
            On this phone?{" "}
            <a href={setUp.uri} className="text-brand underline">
              Open it in your authenticator app
            </a>
            . The code and the key are shown only this once.
          </p>
        </li>
        <li>
          <p className="font-medium">Save these recovery codes somewhere safe, away from your phone.</p>
          <p className="mt-1">If you lose your phone, one of them and your password will sign you in. Each works once. They are shown only this once.</p>
          <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 rounded-md border border-line bg-white p-3 font-mono text-sm" data-testid="recovery-codes">
            {setUp.recoveryCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </li>
        <li>
          <p className="font-medium">Enter the six-digit code the app now shows.</p>
          <form action={prove} className="mt-2 space-y-3">
            <Outcome state={state} />
            <label className="label block">
              Code
              <input name="code" required autoComplete="one-time-code" inputMode="numeric" className="field w-40 font-mono tracking-widest" />
            </label>
            <div className="flex justify-end">
              <button className="btn" disabled={proving}>
                {proving ? "Checking…" : "Turn on two-step sign-in"}
              </button>
            </div>
          </form>
        </li>
      </ol>
    </div>
  );
}
