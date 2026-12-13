"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The three places in the app. A job's own pages, Tasks and Contacts belong to Track. Jobs is there only while job discovery is on. */
export function MainNav({ jobs }: { jobs: boolean }) {
  const pathname = usePathname();
  const under = (...roots: string[]) => roots.some((r) => pathname === r || pathname.startsWith(`${r}/`));
  const links = [
    { href: "/hunt", label: "Hunt", here: under("/hunt") },
    ...(jobs ? [{ href: "/sources", label: "Jobs", here: under("/sources") }] : []),
    { href: "/track", label: "Track", here: under("/track", "/jobs", "/tasks", "/contacts") },
  ];
  return (
    <div className="flex self-stretch gap-[18px] sm:gap-[26px]">
      {links.map((l) => (
        <Link key={l.href} href={l.href} className="top-link" aria-current={l.here ? (pathname === l.href ? "page" : "true") : undefined}>{l.label}</Link>
      ))}
    </div>
  );
}
