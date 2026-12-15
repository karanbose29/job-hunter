"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The header's Sign in link for signed-out visitors, left out on the sign-in page itself. */
export function SignInLink() {
  if (usePathname() === "/login") return null;
  return <Link href="/login" className="btn ml-auto">Sign in</Link>;
}
