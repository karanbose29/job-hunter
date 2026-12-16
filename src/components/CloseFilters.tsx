"use client";

import { useEffect } from "react";

/**
 * Closes an open Jobs filter on a click outside it or on Escape, returning focus to its chip. The
 * filters work without this; on a phone, tapping the dimmed screen already closes them.
 */
export function CloseFilters() {
  useEffect(() => {
    const open = () => document.querySelector<HTMLDetailsElement>('details[name="job-filter"][open]');
    const outside = (e: PointerEvent) => {
      const d = open();
      if (d && !d.contains(e.target as Node)) d.open = false;
    };
    const key = (e: KeyboardEvent) => {
      const d = open();
      if (e.key !== "Escape" || !d) return;
      d.open = false;
      d.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", key); };
  }, []);
  return null;
}
