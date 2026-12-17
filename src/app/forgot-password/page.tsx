import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { ForgotPassword } from "@/components/forgot-password";
import { mailEnabled } from "@/lib/mail";

export const metadata: Metadata = { title: "Forgot password" };

export default async function ForgotPasswordPage() {
  // Whether email is set up is read when the page is asked for, not when it was built.
  await connection();
  return (
    <div className="mx-auto mt-10 max-w-sm">
      <div className="card space-y-4" data-testid="forgot-password">
        {mailEnabled() ? (
          <ForgotPassword />
        ) : (
          <>
            <h1 className="text-xl font-semibold">Forgot your password?</h1>
            <p>Ask MLS staff for a new password link. With it you choose a new password yourself.</p>
          </>
        )}
        <p className="text-center text-sm">
          <Link href="/sign-in" className="text-brand underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
