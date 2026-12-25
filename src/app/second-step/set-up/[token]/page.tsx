import type { Metadata } from "next";
import { SetUpLink } from "@/components/set-up-link";

/*
 * Where the link leads that MLS staff send after resetting a member's second step. Opening the
 * page neither checks nor spends the link; giving the password with it does both.
 */

export const metadata: Metadata = { title: "Set up two-step sign-in again", robots: { index: false, follow: false } };

export default async function SetUpLinkPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <div className="card mx-auto max-w-md space-y-3" data-testid="set-up-link">
      <SetUpLink token={(await params).token} />
    </div>
  );
}
