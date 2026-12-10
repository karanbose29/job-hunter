import type { Metadata } from "next";
import { Geist } from "next/font/google";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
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
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <header className="border-b border-border bg-surface">
          <nav aria-label="Main" className="mx-auto max-w-6xl flex items-center gap-5 px-4 py-3">
            <Link href={signedIn ? "/track" : "/"} className="font-bold text-lg">Job Hunter</Link>
            {signedIn && (
              <>
                <Link href="/track" className="hover:underline">Track</Link>
                <Link href="/jobs/new" className="hover:underline">Add job</Link>
                <Link href="/profile" className="hover:underline">Profile</Link>
                <Link href="/account" className="hover:underline ml-auto">Account</Link>
              </>
            )}
            {!signedIn && <Link href="/login" className="btn ml-auto">Sign in</Link>}
          </nav>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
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
