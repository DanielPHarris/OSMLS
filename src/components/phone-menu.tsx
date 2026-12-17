"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

export type MenuLink = { href: string; label: string; prefetch?: false };

/** The site's menu on a phone: a button at the top right, and everything behind it. */
export function PhoneMenu({ links, who, signOut }: { links: MenuLink[]; who: string; signOut: ReactNode }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const down = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down);
    };
  }, [open]);
  return (
    <div ref={menu} className="ml-auto md:hidden">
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
            {links.map(({ href, label, prefetch }) => (
              <Link key={href} href={href} prefetch={prefetch} onClick={() => setOpen(false)} className="block border-t border-line px-4 py-3 font-medium active:bg-tint">
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center justify-between gap-3 border-t border-line bg-paper px-4 py-3 text-sm">
            <span className="text-muted">{who}</span>
            {signOut}
          </div>
        </div>
      )}
    </div>
  );
}
