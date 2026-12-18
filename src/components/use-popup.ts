"use client";

import { useEffect, useRef, useState } from "react";

/** A menu behind a button: closed by Escape, which goes back to the button, and by a press anywhere else. */
export function usePopup<E extends HTMLElement>() {
  const [open, setOpen] = useState(false);
  const around = useRef<E>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const down = (e: PointerEvent) => {
      if (!around.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down);
    };
  }, [open]);
  return { open, setOpen, around, button };
}
