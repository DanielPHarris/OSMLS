"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Message, Outcome } from "@/components/messages";
import { useActionState } from "react";
import { finishSignIn, finishSignInQuiet, signIn, signInQuiet, type FormState } from "@/app/actions";
import { deviceCan, remember, remembered, setUpHere, shown, signInHere, stopped, withinLimit } from "@/components/passkey";

/** While the page is asking the member's device, it is not to be sent on by anything else (SignedIn, src/components/passkey.tsx). */
const asking = (yes: boolean) => void ((window as { osmlsAsking?: boolean }).osmlsAsking = yes);

/**
 * Signed in, with the box ticked: the device is asked to save a passkey, and then the member goes on,
 * whatever it said. They are signed in already, and setting this up must never stand in their way: told
 * no, not answered in time, or not able, they arrive all the same and the box is simply still unticked.
 */
async function setUpThenGo(next: string) {
  // Someone who must first choose a new password is not asked: nothing else is open to them yet.
  if (next === "/search") {
    try {
      await withinLimit(setUpHere());
    } catch (err) {
      // Already set up on this device counts as on.
      if ((err as Error).name === "InvalidStateError") remember(true);
    }
  }
  window.location.assign(next);
}

export function SignInForm({ trustAllowed }: { trustAllowed: boolean }) {
  const [answer, action, waiting] = useActionState<FormState, FormData>(signIn, {});
  // What the page was told when it signed in by its own hand, in place of the form's own answer.
  const [own, setOwn] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);
  const state = own ?? answer;
  const pending = waiting || busy;
  // Whether this phone or computer can do it. The box is drawn from the first moment and hidden in place on one
  // that cannot, so that the card does not change height once the device has answered.
  const [canFaster, setCanFaster] = useState(true);
  // Whether it is set up on this device. Known from the first moment: the sign-in page marks the document before
  // anything is drawn, so neither the tick nor the wording changes in front of the member.
  const [setUp, setSetUpState] = useState(() => typeof document !== "undefined" && document.documentElement.dataset.faster === "yes");
  const setSetUp = (yes: boolean) => {
    shown(yes);
    setSetUpState(yes);
  };
  const [ticked, setTicked] = useState(false);
  // The page as sent is drawn for a device that is not set up, and what the member sees (the tick, the wording) is
  // put right by the mark on the document. What they do not see, whether the boxes must be filled in and whether
  // the tick asks for anything, is put right here. A value that is right from its first moment is not written into
  // the page, so these wait one moment: "live" is false at first and true after it, and they are always written.
  const live = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const on = live && setUp;
  const [faceProblem, setFaceProblem] = useState("");
  useEffect(() => {
    void deviceCan().then((can) => {
      setCanFaster(can);
      setSetUp(can && remembered());
    });
  }, []);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    // One button. On a device that is set up, "Sign in" with no password typed uses the face or fingerprint.
    if (setUp && !String(data.get("password") ?? "")) {
      event.preventDefault();
      return signInWithFace();
    }
    // A device that cannot do any of this: the form signs in as it always has.
    if (!canFaster) return setOwn(null);
    // One that can. The page signs in by its own hand, so that whatever is to be asked of the device is asked from
    // this same press.
    event.preventDefault();
    setBusy(true);
    asking(true);
    const result = await signInQuiet(data);
    if (result.next) {
      // Ticked, on a device not yet set up: the device is asked to save a passkey, and then they go on. Nothing in between.
      if (!setUp && data.get("faster") === "yes") return setUpThenGo(result.next);
      return window.location.assign(result.next);
    }
    // The password was right, and this account signs in with a passkey. This device may hold one without the page
    // knowing: kept in their Apple or Google account and brought here, or set up here before the browser's memory
    // was cleared. So it is asked, and if it has one they are in. If not, they are told what the account needs.
    if (result.usePasskey) {
      try {
        // Only a passkey for the account whose password was just given: the device may hold someone else's too.
        return window.location.assign(await withinLimit(signInHere(String(data.get("email") ?? ""))));
      } catch {}
    }
    asking(false);
    setBusy(false);
    setOwn(result);
  }

  async function signInWithFace() {
    setBusy(true);
    setFaceProblem("");
    asking(true);
    try {
      window.location.assign(await withinLimit(signInHere()));
    } catch (err) {
      asking(false);
      setBusy(false);
      // Refused by the MLS, or nothing saved here any more: the box comes back unticked, for the password.
      if (!stopped(err)) {
        remember(false);
        setSetUp(false);
        setTicked(false);
      }
      setFaceProblem(stopped(err) ? "You were not signed in. Try again, or use your password." : (err as Error).message || "That did not work on this device. Sign in with your password.");
    }
  }

  // The password was right and the account has a second step: nobody is signed in until it is given.
  if (state.secondStep) return <SecondStep trustAllowed={trustAllowed} faster={state.values?.faster === "yes"} />;
  return (
    <form action={action} onSubmit={onSubmit} className="mt-4 space-y-4">
      <Outcome state={state} />
      <label className="label">
        Email
        <input name="email" type="email" required={!on} autoComplete="username" defaultValue={state.values?.email} className="field" />
      </label>
      <label className="label">
        Password
        <input name="password" type="password" required={!on} autoComplete="current-password" className="field" />
      </label>
      <button className="btn w-full" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
      {faceProblem && (
        <Message tone="refused" testId="face-problem">
          {faceProblem}
        </Message>
      )}
      <label className={`flex items-start gap-2 text-sm ${canFaster ? "" : "invisible"}`} data-testid="faster-box" aria-hidden={!canFaster}>
        {/* Ticked and staying ticked on a device that is set up; unticking it there turns it off for this device. */}
        <input
          type="checkbox"
          // On a device that is already set up the tick only shows that it is on: it asks for nothing new.
          name={on ? undefined : "faster"}
          value="yes"
          className="mt-1"
          disabled={!canFaster}
          checked={canFaster && (setUp || ticked)}
          suppressHydrationWarning
          onChange={(e) => {
            setTicked(e.target.checked);
            if (setUp && !e.target.checked) {
              remember(false);
              setSetUp(false);
            }
          }}
        />
        {/* Both wordings are in the page; the mark on the document chooses, with no change after the first draw. */}
        <span data-testid="faster-words">
          <span className="faster-first">Use my face or fingerprint to sign in next time</span>
          <span className="faster-set">Use my face or fingerprint to sign in</span>
        </span>
      </label>
      <p className="text-center text-sm">
        <Link href="/forgot-password" className="text-brand underline">
          Forgot password?
        </Link>
      </p>
    </form>
  );
}

/** The second step: a code from the member's authenticator app, or one of their recovery codes. */
function SecondStep({ trustAllowed, faster }: { trustAllowed: boolean; faster: boolean }) {
  const [answer, action, waiting] = useActionState<FormState, FormData>(finishSignIn, { secondStep: true });
  const [own, setOwn] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);
  const state = own ?? answer;
  const pending = waiting || busy;
  // The box was ticked at the password: once the code is right, the device is asked from this press, as there.
  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (!faster) return;
    event.preventDefault();
    setBusy(true);
    asking(true);
    const result = await finishSignInQuiet(new FormData(event.currentTarget));
    if (!result.next) {
      asking(false);
      setBusy(false);
      return setOwn(result);
    }
    await setUpThenGo(result.next);
  }
  const [recovery, setRecovery] = useState(false);
  // A recovery code typed where the authenticator's code is asked for is checked as a recovery code, and one that is
  // refused leaves the member on the recovery screen, where the message makes sense.
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.values?.kind === "recovery") setRecovery(true);
  }
  // Run out, or ended by too many wrong codes: there is nothing left to finish.
  if (!state.secondStep)
    return (
      <div className="mt-4 space-y-4" data-testid="second-step-over">
        <Outcome state={state} />
        {/* A whole new page, so that this form starts again from the password. */}
        <a href="/sign-in" className="btn block w-full text-center">
          Sign in again
        </a>
      </div>
    );
  return (
    <form action={action} onSubmit={onSubmit} className="mt-4 space-y-4" data-testid="second-step">
      <p className="text-sm">
        {recovery ? "Enter one of the recovery codes you saved when you set up two-step sign-in. Each works once." : "Your password is right. Now enter the six-digit code from your authenticator app."}
      </p>
      <Outcome state={state} />
      <label className="label">
        {recovery ? "Recovery code" : "Code"}
        <input
          key={recovery ? "recovery" : "code"}
          name="code"
          required
          autoFocus
          // A recovery code is not in any authenticator: the browser is not asked to offer one there.
          autoComplete={recovery ? "off" : "one-time-code"}
          inputMode={recovery ? "text" : "numeric"}
          className="field font-mono tracking-widest"
        />
      </label>
      {trustAllowed && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="trust" value="yes" className="mt-1" />
          <span>
            Trust this device for 30 days: sign in here with your password alone, and a code once a month.{" "}
            <span className="text-muted">Only on a computer or phone that is yours alone.</span>
          </span>
        </label>
      )}
      <button className="btn w-full" disabled={pending}>
        {pending ? "Checking…" : "Finish signing in"}
      </button>
      <p className="text-center text-sm">
        <button type="button" className="text-brand underline" onClick={() => setRecovery(!recovery)}>
          {recovery ? "Use a code from my authenticator app" : "I have lost my phone: use a recovery code"}
        </button>
      </p>
      <p className="text-center text-sm text-muted">Lost your phone and your recovery codes? Ask MLS staff to reset your second step.</p>
    </form>
  );
}
