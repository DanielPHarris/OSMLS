import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "./actions";
import { can, canSeeMembers } from "@/lib/access";
import { getCurrentMember } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "OSMLS",
  description: "An open-source MLS platform",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const current = await getCurrentMember();
  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="border-b border-line bg-white print:hidden">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
            <Link href="/search" className="text-lg font-bold text-brand">
              OSMLS
            </Link>
            {current && (
              <>
                <nav className="flex flex-wrap gap-x-4 gap-y-2 whitespace-nowrap text-sm font-medium max-md:order-last max-md:w-full">
                  <Link href="/search">Search</Link>
                  <Link href="/saved-searches">Saved searches</Link>
                  <Link href="/collections">Collections</Link>
                  {current.OsmlsRole === "agent" && (
                    <>
                      <Link href="/search?mine=1&s=1">My listings</Link>
                      <Link href="/listings/new">New listing</Link>
                    </>
                  )}
                  {canSeeMembers(current) && <Link href="/admin/members">Members</Link>}
                  {can(current, "offices") && <Link href="/admin/offices">Offices</Link>}
                  {can(current, "compliance") && <Link href="/admin/flags">Flags</Link>}
                  {can(current, "imports") && <Link href="/admin/imports">Imports</Link>}
                  {can(current, "data") && <Link href="/admin/data-access">Data access</Link>}
                  {can(current, "settings") && <Link href="/admin/settings">Settings</Link>}
                  {can(current, "settings") && <Link href="/admin/operations">Operations</Link>}
                </nav>
                <div className="ml-auto flex items-center gap-3 whitespace-nowrap text-sm">
                  <span className="text-muted">
                    {current.MemberFullName} · {current.OsmlsRole === "staff" ? "MLS staff" : "Agent"}
                  </span>
                  <form action={signOut}>
                    <button className="btn-secondary !px-3 !py-1">Sign out</button>
                  </form>
                </div>
              </>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
        <footer className="mx-auto max-w-6xl px-4 pb-8 text-center text-xs text-muted print:hidden">
          OSMLS 0.1 development build. All people, offices, and listings are synthetic demo data.
        </footer>
      </body>
    </html>
  );
}
