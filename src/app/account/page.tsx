import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "@/app/actions";
import { ChangePassword } from "@/components/change-password";
import { Message, PageDone } from "@/components/messages";
import { otherSessions } from "@/lib/account";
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
            The password you signed in with no longer meets this MLS&rsquo;s rules: it is too short, or it is on a list of passwords known from data
            breaches. Nothing else can be opened until you have chosen another.
          </p>
        </Message>
      )}
      <section className="card space-y-3" data-testid="change-password">
        <h2 className="text-lg font-semibold">Change your password</h2>
        <ChangePassword elsewhere={elsewhere} />
      </section>
      {mustChangePassword && (
        <form action={signOut} className="flex justify-end">
          <button className="btn-secondary">Sign out</button>
        </form>
      )}
    </div>
  );
}
