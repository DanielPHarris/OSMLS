import type { Metadata } from "next";
import { roleLabel } from "@/lib/lookups";
import Link from "next/link";
import { signOut } from "./actions";
import { AdminMenu } from "@/components/admin-menu";
import { PhoneMenu, type MenuLink } from "@/components/phone-menu";
import { can, canSeeMembers, isStaff } from "@/lib/access";
import { hasInventedPeople } from "@/lib/installation";
import { getCurrentMember } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "OSMLS",
  description: "An open-source MLS platform",
};

// Never fetched ahead: each new listing is given an address of its own when it is asked for.
const newListing: MenuLink = { href: "/drafts/new", label: "New listing", prefetch: false };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const current = await getCurrentMember();
  const links: MenuLink[] = current
    ? [
        { href: "/search", label: "Search" },
        { href: "/saved-searches", label: "Saved searches" },
        { href: "/collections", label: "Collections" },
        ...(current.OsmlsRole === "agent" ? [{ href: "/search?mine=1&s=1", label: "My listings" }, { href: "/drafts", label: "My drafts" }, newListing] : []),
        // Brokerage staff have no listings of their own: what they work on is on their Assistants page. An agent reaches
        // theirs, and a broker the listings they answer for, from My listings, so that this line stays one line.
        ...(current.OsmlsRole === "brokerage" ? [{ href: "/assistants", label: "Assistants" }] : []),
      ]
    : [];
  const admin: MenuLink[] = current
    ? [
        ...(canSeeMembers(current) ? [{ href: "/admin/members", label: "Members" }] : []),
        ...(can(current, "offices") ? [{ href: "/admin/offices", label: "Offices" }] : []),
        ...(can(current, "compliance") ? [{ href: "/admin/flags", label: "Flags" }] : []),
        ...(can(current, "imports") ? [{ href: "/admin/imports", label: "Imports" }] : []),
        ...(can(current, "data") ? [{ href: "/admin/data-access", label: "Data access" }] : []),
        ...(can(current, "staff") ? [{ href: "/admin/sign-in", label: "Sign-in security" }] : []),
        ...(isStaff(current) ? [{ href: "/admin/expiration", label: "Listing expiry" }] : []),
        ...(can(current, "settings")
          ? [{ href: "/admin/status-changes", label: "Status changes" }, { href: "/admin/assistants", label: "Assistants" }, { href: "/admin/listing-visibility", label: "Who sees a listing" }, { href: "/admin/fair-housing", label: "Fair housing" }, { href: "/admin/settings", label: "Settings" }, { href: "/admin/operations", label: "Operations" }]
          : []),
      ]
    : [];
  const who = current ? `${current.MemberFullName} · ${roleLabel(current.OsmlsRole)}` : "";
  const signOutButton = (
    <form action={signOut}>
      <button className="btn-secondary !px-3">Sign out</button>
    </form>
  );
  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="relative border-b border-line bg-white print:hidden">
          <div className="mx-auto flex max-w-6xl items-center gap-x-6 px-4 py-3 max-md:py-1.5">
            <Link href="/search" className="text-lg font-bold text-brand">
              OSMLS
            </Link>
            {current && (
              <>
                <nav className="flex gap-4 whitespace-nowrap text-sm font-medium max-md:hidden">
                  {links.map(({ href, label, prefetch }) => <Link key={href} href={href} prefetch={prefetch}>{label}</Link>)}
                  {admin.length > 0 && <AdminMenu links={admin} />}
                </nav>
                {/* A long name is cut short before anything is pushed to a second line. */}
                <div className="ml-auto flex min-w-0 items-center gap-3 whitespace-nowrap text-sm max-md:hidden">
                  <Link href="/account" className="truncate text-muted hover:underline" title={`${who}. Your account`}>
                    {who}
                  </Link>
                  {signOutButton}
                </div>
                <PhoneMenu links={links} admin={admin} who={who} signOut={signOutButton} />
              </>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
        <footer className="mx-auto max-w-6xl px-4 pb-8 text-center text-xs text-muted print:hidden">
          OSMLS 0.1 development build.{(await hasInventedPeople()) && " All people, offices, and listings are synthetic demo data."}
        </footer>
      </body>
    </html>
  );
}
