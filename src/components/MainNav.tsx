"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The main places in the app. A job's own pages and Tasks belong to Track; contacts belong to Referrals. Jobs is there only while job discovery is on. */
export function MainNav({ jobs }: { jobs: boolean }) {
  const pathname = usePathname();
  const under = (...roots: string[]) => roots.some((r) => pathname === r || pathname.startsWith(`${r}/`));
  const links = [
    { href: "/hunt", label: "Hunt", here: under("/hunt") },
    { href: "/contacts", label: "Referrals", here: under("/contacts") },
    ...(jobs ? [{ href: "/sources", label: "Jobs", here: under("/sources") }] : []),
    { href: "/track", label: "Track", here: under("/track", "/jobs", "/tasks") },
  ];
  return (
    <div className="flex self-stretch gap-[min(16px,3.4vw)] sm:gap-[26px]">
      {links.map((l) => (
        <Link key={l.href} href={l.href} className="top-link" aria-current={l.here ? (pathname === l.href ? "page" : "true") : undefined}>{l.label}</Link>
      ))}
    </div>
  );
}
