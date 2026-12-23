"use client";
import { useEffect } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Links such as /account#insiders point at a section that starts closed. This opens it: the
 * element with that id when it is a <details>, or the <details data-hash-open> inside it. It runs
 * again after a form sends the page back with ?ok= or ?err=, which does not fire hashchange.
 */
export function OpenOnHash() {
  const query = useSearchParams().toString();
  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      const box = el?.matches("details") ? el : el?.querySelector("details[data-hash-open]");
      if (box instanceof HTMLDetailsElement && !box.open) {
        box.open = true;
        el!.scrollIntoView({ block: "start" });
      }
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [query]);
  return null;
}
