"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePopup } from "./use-popup";

export type MenuLink = { href: string; label: string; prefetch?: false };

/** The site's menu on a phone: a button at the top right, and everything behind it. */
export function PhoneMenu({ links, admin, who, signOut }: { links: MenuLink[]; admin: MenuLink[]; who: string; signOut: ReactNode }) {
  const { open, setOpen, around, button } = usePopup<HTMLDivElement>();
  const item = ({ href, label, prefetch }: MenuLink) => (
    <Link key={href} href={href} prefetch={prefetch} onClick={() => setOpen(false)} className="block border-t border-line px-4 py-3 font-medium active:bg-tint">
      {label}
    </Link>
  );
  return (
    <div ref={around} className="ml-auto md:hidden">
      <button
        ref={button}
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls="phone-menu"
        onClick={() => setOpen(!open)}
        className="-mr-2 flex size-11 items-center justify-center rounded-md"
      >
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} />
        </svg>
      </button>
      {open && (
        <div id="phone-menu" className="absolute inset-x-0 top-full z-50 max-h-[80dvh] overflow-auto border-b border-line bg-white shadow-xl">
          <nav aria-label="Menu">
            {links.map(item)}
            {admin.length > 0 && <p className="border-t border-line bg-paper px-4 py-2 text-xs font-semibold text-muted">Administration</p>}
            {admin.map(item)}
          </nav>
          <div className="flex items-center justify-between gap-3 border-t border-line bg-paper px-4 py-3 text-sm">
            <Link href="/account" className="text-muted underline" onClick={() => setOpen(false)}>
              {who}
            </Link>
            {signOut}
          </div>
        </div>
      )}
    </div>
  );
}
