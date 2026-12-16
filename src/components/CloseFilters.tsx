"use client";

import { useEffect } from "react";

/**
 * Closes an open dropdown made of <details name={name}> (Jobs' filters, Referrals' Add menu) on a
 * click outside it or on Escape, returning focus to its summary. They work without this.
 */
export function CloseFilters({ name = "job-filter" }: { name?: string }) {
  useEffect(() => {
    const open = () => document.querySelector<HTMLDetailsElement>(`details[name="${name}"][open]`);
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
  }, [name]);
  return null;
}
