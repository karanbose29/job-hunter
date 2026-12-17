"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * The slide-over panel for one person on /admin. It is part of the page link (?user=), so back and
 * bookmarks work. Esc or ✕ closes it; the heading takes focus when it opens.
 */
export function PanelShell({ title, closeHref, children }: { title: string; closeHref: string; children: React.ReactNode }) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [title]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Esc in an open dialog or a field closes that first.
      if (e.key !== "Escape" || document.querySelector("dialog[open]") || (e.target as HTMLElement).closest("input,select,textarea")) return;
      router.push(closeHref, { scroll: false });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [closeHref, router]);
  return (
    <aside className="admin-panel" role="dialog" aria-modal="false" aria-labelledby="panel-title">
      <div className="mb-3 flex items-start gap-2">
        <h2 id="panel-title" ref={heading} tabIndex={-1} className="min-w-0 flex-1 break-words text-lg outline-none">{title}</h2>
        <Link href={closeHref} scroll={false} className="btn min-h-10" aria-label="Close">✕</Link>
      </div>
      {children}
    </aside>
  );
}
