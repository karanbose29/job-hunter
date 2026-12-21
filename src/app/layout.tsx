import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import Link from "next/link";
import { AccountMenu } from "@/components/AccountMenu";
import { AnalyticsUser } from "@/components/AnalyticsUser";
import { AskJobHunter } from "@/components/AskJobHunter";
import { gaId, sessionRecordingEnabled } from "@/lib/analytics";
import { isTestAccount } from "@/lib/analytics-server";
import { HostedAi } from "@/components/HostedAi";
import { InstallBar } from "@/components/InstallBar";
import { Logo } from "@/components/Logo";
import { SignInLink } from "@/components/SignInLink";
import { MainNav } from "@/components/MainNav";
import { hostedCopy, hostedEngine } from "@/lib/ai/hosted";
import { INSTALL_SCRIPT } from "@/lib/install-script";
import { sourcesEnabled } from "@/lib/services/sources";
import { createClient } from "@/lib/supabase/server";
import { THEME_SCRIPT } from "@/lib/theme";
import { signOutAction } from "./session-actions";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin", "latin-ext"] });

export const metadata: Metadata = {
  title: "Job Hunter",
  description: "Organise your job search: truthful applications, tracking and next actions in one private workspace.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#0E0E10" },
  ],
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
  // Signed-out pages share the landing page's width; inside, the bar runs the full width of the screen.
  const width = signedIn ? "max-w-6xl" : "max-w-[1240px]";
  const ai = hostedCopy(await hostedEngine());
  return (
    // The theme script sets data-theme on <html> before React starts, so the two may differ here.
    <html lang="en" className={`${inter.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: INSTALL_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        {(sessionRecordingEnabled() || gaId()) && <AnalyticsUser userId={user?.id ?? null} admin={user ? (await supabase.rpc("is_admin")).data === true : false} test={user ? await isTestAccount(supabase, user.id) : false} />}
        <header className={signedIn ? "border-b border-border" : ""}>
          <nav aria-label="Main" className={`flex items-center ${signedIn ? "min-h-12 sm:min-h-14 px-3 gap-3 sm:gap-8 sm:px-6" : `min-h-[60px] px-4 mx-auto ${width} py-2.5`}`}>
            <Link href={signedIn ? "/dashboard" : "/"} aria-label="Job Hunter, home" className={`rounded-md ${signedIn ? "max-[340px]:hidden" : ""}`}><Logo compact={signedIn} /></Link>
            {signedIn && <MainNav jobs={sourcesEnabled()} />}
            {signedIn && <AccountMenu initials={initials} name={name} email={email} signOut={signOutAction} />}
            {!signedIn && <SignInLink />}
          </nav>
        </header>
        <main className={`mx-auto w-full ${width} flex-1 px-4 py-6`}>
          {deleting && (
            <p className="notice notice-warn mb-4" role="status">
              Your account deletion has not finished, so nothing new is saved. <Link href="/account" className="link">Finish deleting it</Link>.
            </p>
          )}
          <HostedAi copy={ai}>{children}</HostedAi>
        </main>
        {signedIn && !deleting && <AskJobHunter />}
        <footer className="border-t border-border">
          <div className={`mx-auto w-full ${width} px-4 py-3 sm:py-5 ${signedIn && !deleting ? "pb-20 sm:pb-5 sm:pr-20" : ""} text-xs leading-relaxed text-muted flex flex-wrap gap-x-6 gap-y-1`}>
            <p className="mr-auto">Job Hunter helps you organise your search. It does not apply for you or promise interviews.</p>
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <Link href="/privacy" className="hover:underline">Privacy</Link>
              <Link href="/terms" className="hover:underline">Terms</Link>
              <a href="mailto:hello@job-hunter.tech" className="hover:underline">Support: hello@job-hunter.tech</a>
            </p>
          </div>
        </footer>
        <InstallBar />
      </body>
    </html>
  );
}
