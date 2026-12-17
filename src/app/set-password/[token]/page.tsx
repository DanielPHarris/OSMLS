import type { Metadata } from "next";
import { SetPassword } from "@/components/set-password";

/*
 * Where a "set your password" link leads. Opening the page neither checks nor
 * spends the link; submitting the form does both.
 */

export const metadata: Metadata = { title: "Set your password", robots: { index: false, follow: false } };

export default async function SetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <div className="card mx-auto max-w-md space-y-3" data-testid="set-password">
      <SetPassword token={(await params).token} />
    </div>
  );
}
