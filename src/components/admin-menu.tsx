"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { MenuLink } from "./phone-menu";
import { usePopup } from "./use-popup";

/** What this member may administer, behind one button, so that the header has room however much that is. */
export function AdminMenu({ links }: { links: MenuLink[] }) {
  const { open, setOpen, around, button } = usePopup<HTMLDivElement>();
  const here = usePathname();
  return (
    <div ref={around} className="relative" onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button ref={button} type="button" aria-expanded={open} aria-controls="admin-menu" onClick={() => setOpen(!open)} className={`flex items-center gap-1.5 ${here.startsWith("/admin") ? "text-brand" : ""}`}>
        Administration
        <svg viewBox="0 0 12 8" className={`w-2.5 text-muted transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="m1 1.5 5 5 5-5" />
        </svg>
      </button>
      <div id="admin-menu" hidden={!open} className="absolute left-0 top-full z-50 mt-2 min-w-48 rounded-md border border-line bg-white py-1 shadow-xl">
        {links.map(({ href, label }) => (
          <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={here.startsWith(href) ? "page" : undefined} className="block px-4 py-2 hover:bg-tint aria-[current=page]:text-brand">
            {label}
          </Link>
        ))}
      </div>
    </div>
  );
}
