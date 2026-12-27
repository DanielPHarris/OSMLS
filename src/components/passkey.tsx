"use client";

import { platformAuthenticatorIsAvailable, startAuthentication, startRegistration, WebAuthnAbortService } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { Message } from "@/components/messages";
import { passkeyRemove, passkeySetUpBegin, passkeySetUpFinish, passkeySignInBegin, passkeySignInFinish, type PasskeyAnswer } from "@/app/passkey-actions";

/*
 * Face or fingerprint sign-in, on the member's side of it: asking their phone or computer, and
 * remembering on that device that it is set up.
 *
 * Two rules, both learned by trying it with real devices:
 *
 * - A device is asked only when the member presses something. A page that asks by itself (to
 *   offer a saved sign-in in the email box, say) was seen to ask many times over in a moment, and
 *   on a Mac the system's passkey service then stopped showing its prompt for every later request,
 *   from any page, until it was restarted. Whether the one caused the other was not proved. Nothing
 *   here asks unprompted.
 * - A device that never answers must not hold anyone up. A request can go unanswered for ever,
 *   with no error, and not every browser honours the request's own time limit. So every request
 *   made on a member's way in is given one here, and when it passes the member goes on as if the
 *   device had said no.
 */

export const DEVICE_ANSWER_LIMIT_MS = 30_000;

/**
 * `asked`, or a refusal like the device's own once the limit has passed. The request is ended, so that no prompt
 * appears afterwards. Everything here that asks a device goes through it.
 */
export function withinLimit<T>(asked: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // Tests set a short limit of their own.
    const limit = (window as { osmlsDeviceLimit?: number }).osmlsDeviceLimit ?? DEVICE_ANSWER_LIMIT_MS;
    const timer = window.setTimeout(() => {
      WebAuthnAbortService.cancelCeremony();
      const err = new Error("The device did not answer.");
      err.name = "AbortError";
      reject(err);
    }, limit);
    asked.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** The member said no at their device, or it did not answer in time. Nothing is wrong, and nothing is said about it on their way in. */
export const stopped = (err: unknown) => (err as Error).name === "NotAllowedError" || (err as Error).name === "AbortError";

/** A refusal by the MLS, with what it asks for before it will go on. */
export class Refused extends Error {
  constructor(readonly answer: Extract<PasskeyAnswer<unknown>, { ok: false }>) {
    super(answer.message);
  }
}
const given = <T,>(answer: PasskeyAnswer<T>): T => {
  if (!answer.ok) throw new Refused(answer);
  return answer.value;
};

type Asked<T extends (...args: never[]) => unknown> = Parameters<T>[0] extends { optionsJSON: infer O } ? O : never;

/** Sets it up on this device. Throws what the device said if it said no, or a Refused if the MLS wants something first. */
export async function setUpHere(proof?: { password?: string; code?: string }) {
  const options = given(await passkeySetUpBegin(proof));
  const response = await startRegistration({ optionsJSON: options as unknown as Asked<typeof startRegistration> });
  given(await passkeySetUpFinish(response));
  remember(true);
}

/** Signs in with the passkey this device holds, and says where to go. Throws if the device says no or the MLS refuses it. */
export async function signInHere(expected?: string): Promise<string> {
  const options = given(await passkeySignInBegin());
  const response = await startAuthentication({ optionsJSON: options as unknown as Asked<typeof startAuthentication> });
  // `expected`: the address just typed with its password. A passkey for any other account is refused.
  const next = given(await passkeySignInFinish(response, expected));
  remember(true);
  return next;
}

/*
 * This phone or computer remembers that face or fingerprint sign-in is set up on it, so that the
 * sign-in page can show the box ticked. It is only what the page shows: it gives nothing away and
 * opens nothing, and a device that has forgotten it signs in by password and can tick the box again.
 */
const KEY = "osmls-faster";
export const remembered = () => {
  try {
    return window.localStorage.getItem(KEY) === "yes";
  } catch {
    return false;
  }
};
export function remember(yes: boolean) {
  try {
    if (yes) window.localStorage.setItem(KEY, "yes");
    else window.localStorage.removeItem(KEY);
  } catch {}
  shown(yes);
}
/** What the sign-in page draws for this device, readable before the page's own code has started (src/app/sign-in/page.tsx). */
export function shown(yes: boolean) {
  if (yes) document.documentElement.dataset.faster = "yes";
  else delete document.documentElement.dataset.faster;
}

/** Whether this phone or computer has a face, fingerprint or PIN of its own to ask. */
export const deviceCan = () => platformAuthenticatorIsAvailable().catch(() => false);

/**
 * Someone already signed in who opens the sign-in page is sent on. Not by the server: signing in
 * with the box ticked makes that page draw again while the device is still asking, and to be sent
 * on then would cut the device off.
 */
export function SignedIn() {
  useEffect(() => {
    if (!(window as { osmlsAsking?: boolean }).osmlsAsking) window.location.replace("/search");
  }, []);
  return null;
}

const said = (err: unknown) => (stopped(err) ? "Nothing was changed. You can try again." : err instanceof Refused ? err.message : "That did not work on this device.");

/**
 * On the account page: what is set up, removing one, and setting it up on the device in hand. The
 * MLS may ask for the member's password first, and a code where they have an authenticator; or, where
 * a passkey is all that stands as their second step, for the passkey itself.
 */
export function PasskeyManage({ held }: { held: { id: string; added: string; synced: boolean }[] }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [can, setCan] = useState(true);
  // What was being done when the MLS asked for more, so that it can be done once that is given.
  const [waiting, setWaiting] = useState<{ what: "set-up" | "remove"; id?: string; needs: "password" | "password-and-code" } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => void deviceCan().then(setCan), []);

  async function attempt(what: "set-up" | "remove", id: string | undefined, proof?: { password?: string; code?: string }, again = true): Promise<void> {
    setBusy(true);
    setProblem("");
    setErrors({});
    try {
      if (what === "set-up") await withinLimit(setUpHere(proof));
      else {
        const done = await passkeyRemove(id!, proof);
        if (!done.ok) throw new Refused(done);
        if (held.length === 1) remember(false);
      }
      window.location.reload();
    } catch (err) {
      const needs = err instanceof Refused ? err.answer.needs : undefined;
      if (needs === "passkey" && again) {
        // A passkey is what proves them: asked for now, and then the same thing is tried once more.
        try {
          await withinLimit(signInHere());
        } catch (inner) {
          setBusy(false);
          return setProblem(stopped(inner) ? "Nothing was changed. Use your face or fingerprint to confirm it is you." : said(inner));
        }
        return attempt(what, id, undefined, false);
      }
      setBusy(false);
      if (needs === "password" || needs === "password-and-code") {
        setWaiting({ what, id, needs });
        setErrors(err instanceof Refused ? (err.answer.errors ?? {}) : {});
        // The first time, they are simply asked. A message is for something given and refused.
        if (proof) setProblem((err as Error).message);
        return;
      }
      setProblem(said(err));
    }
  }

  return (
    <section className="card space-y-3" aria-labelledby="passkey-heading" data-testid="own-passkeys">
      <h2 id="passkey-heading" className="text-lg font-semibold">
        Face or fingerprint sign-in: <span data-testid="passkey-state">{held.length > 0 ? "On" : "Off"}</span>
      </h2>
      <p className="text-sm text-muted">
        Sign in with your face, your fingerprint or your device&rsquo;s PIN and type nothing. Only on a phone or computer that is yours alone.
        {held.length === 0 && " You can also turn it on with the tick box when you sign in."}
      </p>
      {held.length > 0 && (
        <ul className="divide-y divide-line text-sm" data-testid="passkey-list">
          {held.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                Set up {k.added}
                {k.synced && <span className="text-muted"> · kept in your Apple, Google or Microsoft account, so it may work on your other devices</span>}
              </span>
              <button type="button" className="text-brand underline" disabled={busy} onClick={() => attempt("remove", k.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {held.length > 0 && <p className="text-sm text-muted">Removing one stops it working here at once. Your phone or computer may go on listing it among its saved passwords.</p>}
      {waiting && (
        <form
          className="space-y-3 rounded-md border border-line p-3"
          data-testid="passkey-proof"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void attempt(waiting.what, waiting.id, { password: String(data.get("password") ?? ""), code: String(data.get("code") ?? "") });
          }}
        >
          <p className="text-sm">{waiting.what === "set-up" ? "To set it up, confirm it is you." : "To remove it, confirm it is you."}</p>
          <label className="label">
            Your password
            <input name="password" type="password" required autoFocus autoComplete="current-password" className="field" aria-invalid={!!errors.password} />
          </label>
          {waiting.needs === "password-and-code" && (
            <label className="label">
              A code from your authenticator app, or a recovery code
              <input name="code" required autoComplete="one-time-code" className="field font-mono tracking-widest" aria-invalid={!!errors.code} />
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setWaiting(null)}>
              Cancel
            </button>
            <button className="btn" disabled={busy}>
              {busy ? "Waiting…" : waiting.what === "set-up" ? "Set up" : "Remove"}
            </button>
          </div>
        </form>
      )}
      {problem && (
        <Message tone="refused" testId="passkey-problem">
          {problem}
        </Message>
      )}
      {!waiting &&
        (can ? (
          <div className="flex justify-end">
            <button type="button" className="btn" onClick={() => attempt("set-up", undefined)} disabled={busy}>
              {busy ? "Waiting for your device…" : held.length === 0 ? "Set up" : "Set up on this device"}
            </button>
          </div>
        ) : (
          <p className="text-sm text-muted" data-testid="passkey-cannot">
            This phone or computer cannot do it. Open this page on one that unlocks with your face, your fingerprint or a PIN.
          </p>
        ))}
    </section>
  );
}

/**
 * On the page a member is sent to when they owe a second step: the easy way first. One button; the
 * device asks, and they carry on. Not shown on a device that cannot do it.
 */
export function PasskeyAsSecondStep() {
  const [can, setCan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [askPassword, setAskPassword] = useState(false);
  useEffect(() => void deviceCan().then(setCan), []);
  if (!can) return null;
  async function setUp(password?: string) {
    setBusy(true);
    setProblem("");
    try {
      await withinLimit(setUpHere(password ? { password } : undefined));
      // A whole new page: what this session may open has just changed.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/search");
    } catch (err) {
      setBusy(false);
      if (err instanceof Refused && err.answer.needs === "password") {
        setAskPassword(true);
        if (password) setProblem(err.message);
        return;
      }
      setProblem(stopped(err) ? "Nothing was set up. You can try again, or use an authenticator app below." : said(err));
    }
  }
  return (
    <section className="card space-y-3" data-testid="passkey-as-second-step">
      <h2 className="text-lg font-semibold">Use your face or fingerprint</h2>
      <p className="text-sm">
        The quickest way. Your phone or computer asks for your face, your fingerprint or its PIN, and from then on that is how you sign in. Nothing to
        install and no codes. Only on a device that is yours alone.
      </p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void setUp(askPassword ? String(new FormData(event.currentTarget).get("password") ?? "") : undefined);
        }}
      >
        {askPassword && (
          <label className="label">
            Your password
            <input name="password" type="password" required autoFocus autoComplete="current-password" className="field" />
          </label>
        )}
        {problem && (
          <Message tone="refused" testId="passkey-problem">
            {problem}
          </Message>
        )}
        <div className="flex justify-end">
          <button className="btn" disabled={busy}>
            {busy ? "Waiting for your device…" : "Use my face or fingerprint"}
          </button>
        </div>
      </form>
    </section>
  );
}
