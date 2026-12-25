import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "@/app/actions";
import { ChangePassword } from "@/components/change-password";
import { Message, PageDone } from "@/components/messages";
import { otherSessions } from "@/lib/account";
import { browserInBrief, ownRecentSignIns } from "@/lib/account-events";
import { mlsTimes } from "@/lib/market-time";
import { getMemberChoosingPassword } from "@/lib/session";

/*
 * A member's own account. It is also the one page open to a member whose password no longer
 * meets the rules: they are sent here from sign-in, and from every other page, until they
 * have chosen another.
 */

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ changed?: string }> }) {
  const { current, mustChangePassword } = await getMemberChoosingPassword();
  const changed = (await searchParams).changed === "password" && !mustChangePassword;
  const elsewhere = await otherSessions(current.OsmlsUserId);
  const signIns = mustChangePassword ? [] : await ownRecentSignIns(current.OsmlsUserId);
  const formatDateTime = await mlsTimes();
  if (changed)
    return (
      // The whole page says it, and the boxes are gone, so that it cannot look as if it were still to be done.
      <div className="card mx-auto max-w-md" data-testid="change-password">
        <PageDone title="Your password is changed">
          <p>You are still signed in here, and have been signed out everywhere else.</p>
          <Link href="/search" className="btn w-full !py-3 !text-base">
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
      <section className="card space-y-3" data-testid="change-password">
        <h2 className="text-lg font-semibold">Change your password</h2>
        <ChangePassword elsewhere={elsewhere} />
      </section>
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
