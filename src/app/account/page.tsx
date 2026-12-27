import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "@/app/actions";
import { ChangePassword } from "@/components/change-password";
import { Message, PageDone } from "@/components/messages";
import { otherSessions } from "@/lib/account";
import { browserInBrief, ownRecentSignIns } from "@/lib/account-events";
import { mlsTimes } from "@/lib/market-time";
import { getMemberChoosingPassword } from "@/lib/session";
import { latestSignInSettings, secondStepAskedOf } from "@/lib/sign-in-settings";
import { ForgetDevices } from "@/components/forget-devices";
import { TurnOffSecondStep } from "@/components/turn-off-second-step";
import { redirect } from "next/navigation";
import { PasskeyManage } from "@/components/passkey";
import { passkeysOf } from "@/lib/passkeys";

/*
 * A member's own account. It is also the one page open to a member whose password no longer
 * meets the rules: they are sent here from sign-in, and from every other page, until they
 * have chosen another.
 */

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ changed?: string }> }) {
  const { current, mustChangePassword, mustSetUpSecondStep, hasSecondStep, hasPasskey } = await getMemberChoosingPassword();
  // A new password comes first; then, for whoever owes one, a second step.
  if (!mustChangePassword && mustSetUpSecondStep) redirect("/account/second-step");
  const what = (await searchParams).changed;
  const changed = what === "password" && !mustChangePassword;
  const signInRule = await latestSignInSettings();
  const secondStepAsked = secondStepAskedOf(current, signInRule);
  const elsewhere = await otherSessions(current.OsmlsUserId);
  const signIns = mustChangePassword ? [] : await ownRecentSignIns(current.OsmlsUserId);
  const formatDateTime = await mlsTimes();
  const passkeys = mustChangePassword ? [] : (await passkeysOf(current.OsmlsUserId)).map((k) => ({ id: k.id, added: k.createdAt ? formatDateTime(k.createdAt) : "", synced: k.synced }));
  if (changed)
    return (
      // The whole page says it, and the boxes are gone, so that it cannot look as if it were still to be done.
      <div className="card mx-auto max-w-md" data-testid="change-password">
        <PageDone title="Your password is changed">
          <p>You are still signed in here, and have been signed out everywhere else.</p>
          <Link href="/search" className="btn w-full">
            Carry on
          </Link>
        </PageDone>
      </div>
    );
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-2xl font-semibold">Your account</h1>
      <p className="text-sm text-muted" data-testid="account-who">
        {current.MemberFullName} · {current.MemberEmail}
      </p>
      {mustChangePassword && (
        <Message tone="attention" testId="must-change-password">
          <p className="font-medium">Choose a new password to carry on.</p>
          <p className="mt-1">
            The password you signed in with no longer meets this MLS&rsquo;s rules: it is too short, or it is commonly used or has appeared in a data
            breach. Nothing else can be opened until you have chosen another.
          </p>
        </Message>
      )}
      {/* The easy way to protect an account comes first. */}
      {!mustChangePassword && <PasskeyManage held={passkeys} />}
      <section className="card space-y-3" data-testid="change-password">
        <h2 className="text-lg font-semibold">Change your password</h2>
        <ChangePassword elsewhere={elsewhere} email={current.MemberEmail} />
      </section>
      {!mustChangePassword && (
        <section className="card space-y-3" aria-labelledby="second-step-heading" data-testid="own-second-step">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Other ways to protect your account</p>
          <h2 id="second-step-heading" className="text-lg font-semibold">
            Authenticator app: <span data-testid="second-step-state">{hasSecondStep ? "On" : "Off"}</span>
          </h2>
          {what === "second-step" && hasSecondStep && (
            <Message tone="done" testId="second-step-done">
              Two-step sign-in is on. From now on signing in takes your password and a code from your authenticator app. Keep your recovery codes
              somewhere safe, away from your phone.
            </Message>
          )}
          {what === "second-step-off" && !hasSecondStep && (
            <Message tone="done" testId="second-step-done">
              Two-step sign-in is off. Your password alone now signs you in.
            </Message>
          )}
          <p className="text-sm text-muted">
            {hasSecondStep
              ? "Signing in takes your password and then a six-digit code from your authenticator app. If you lose your phone, your password and one of your recovery codes sign you in."
              : "With it on, signing in takes your password and then a six-digit code from an authenticator app on your phone, so someone who learns your password still cannot get in."}
            {secondStepAsked && (hasPasskey && !hasSecondStep ? " This MLS requires a second step for your account, and your face or fingerprint sign-in is one." : " This MLS requires a second step for your account.")}
          </p>
          <p>
            <Link href="/account/second-step" className={hasSecondStep ? "text-sm text-brand underline" : "btn"}>
              {hasSecondStep ? "New phone, or recovery codes used up? Set up a new authenticator" : "Set up two-step sign-in"}
            </Link>
          </p>
          {hasSecondStep && signInRule.trustedDevicesAllowed && <ForgetDevices />}
          {hasSecondStep && !secondStepAsked && <TurnOffSecondStep email={current.MemberEmail} />}
        </section>
      )}
      {!mustChangePassword && (
        <section className="card space-y-3" aria-labelledby="sign-ins-heading" data-testid="own-sign-ins">
          <h2 id="sign-ins-heading" className="text-lg font-semibold">
            Recent sign-ins
          </h2>
          <p className="text-sm text-muted">If one of these was not you, change your password now and tell MLS staff.</p>
          <ul className="divide-y divide-line text-sm">
            {signIns.map((e) => (
              <li key={e.EventKey} className="flex flex-wrap justify-between gap-x-4 py-2">
                <span>
                  {e.Kind} · {browserInBrief(e.UserAgent)}
                  {e.IpAddress ? ` · ${e.IpAddress}` : ""}
                </span>
                <span className="whitespace-nowrap text-muted">{formatDateTime(e.At)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {mustChangePassword && (
        <form action={signOut} className="flex justify-end">
          <button className="btn-secondary">Sign out</button>
        </form>
      )}
    </div>
  );
}
