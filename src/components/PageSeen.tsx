"use client";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { pageName } from "@/lib/usage-events";

/** Tells our own server which kind of page was opened. Sends that one word, not the address. */
export function PageSeen() {
  const path = usePathname();
  const page = pageName(path);
  useEffect(() => {
    if (page) void fetch("/api/seen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ page }), keepalive: true }).catch(() => {});
  }, [page, path]);
  return null;
}
