import type { Metadata } from "next";
import { Geist } from "next/font/google";
import Link from "next/link";
import { AccountMenu } from "@/components/AccountMenu";
import { sourcesEnabled } from "@/lib/services/sources";
import { createClient } from "@/lib/supabase/server";
import { signOutAction } from "./session-actions";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Job Hunter",
  description: "Organise your job search: truthful applications, tracking and next actions in one private workspace.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const signedIn = !!data.user;
  // A deletion that stopped part-way is shown on every page until it is finished.
  const user = data.user;
  // The menu shows the name from the latest profile, falling back to the email address.
  const name = user
    ? String((await supabase.from("profile_versions").select("data->>full_name").eq("user_id", user.id).order("version", { ascending: false }).limit(1).maybeSingle()).data?.full_name ?? "").trim()
    : "";
  const email = user?.email ?? "";
  const initials = (name ? name.split(/\s+/).slice(0, 2).map((w) => w[0]) : [email[0] ?? "?"]).join("").toUpperCase();
  const deleting = data.user ? (await supabase.from("account_deletions").select("user_id").eq("user_id", data.user.id).maybeSingle()).data !== null : false;
  const searchLinks = [
    ...(sourcesEnabled() ? [{ href: "/sources", label: "Find jobs" }] : []),
    { href: "/tasks", label: "Tasks" },
    { href: "/contacts", label: "Contacts" },
    { href: "/alerts", label: "Alerts" },
    { href: "/jobs/new", label: "Add job" },
  ];
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <header className="border-b border-border bg-surface">
          <nav aria-label="Main" className="mx-auto max-w-6xl flex items-center gap-4 sm:gap-5 px-4 py-2.5">
            <Link href={signedIn ? "/hunt" : "/"} className="font-bold text-lg whitespace-nowrap">Job Hunter</Link>
            {signedIn && (
              <>
                <Link href="/hunt" className="hover:underline whitespace-nowrap">Hunt</Link>
                <Link href="/track" className="hover:underline whitespace-nowrap">Track</Link>
                {/* On narrow screens these move into the account menu, so the bar stays on one line. */}
                {searchLinks.map((l) => (
                  <Link key={l.href} href={l.href} className="hidden md:inline hover:underline whitespace-nowrap">{l.label}</Link>
                ))}
                <AccountMenu initials={initials} name={name} email={email} signOut={signOutAction} searchLinks={searchLinks} />
              </>
            )}
            {!signedIn && <Link href="/login" className="btn ml-auto">Sign in</Link>}
          </nav>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
          {deleting && (
            <p className="notice notice-warn mb-4" role="status">
              Your account deletion has not finished, so nothing new is saved. <Link href="/account" className="link">Finish deleting it</Link>.
            </p>
          )}
          {children}
        </main>
        <footer className="mx-auto w-full max-w-6xl px-4 py-6 hint">
          <p>Job Hunter helps you organise your search. It does not apply for you or promise interviews.</p>
          <p className="mt-2 flex flex-wrap gap-4">
            <Link href="/privacy" className="hover:underline">Privacy</Link>
            <Link href="/terms" className="hover:underline">Terms</Link>
            <a href="mailto:hello@job-hunter.tech" className="hover:underline">Support: hello@job-hunter.tech</a>
          </p>
        </footer>
      </body>
    </html>
  );
}
