import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Refreshes the Supabase session cookie and sends signed-out visitors to /login.
// This is an optimistic check only; every page and action verifies the user again.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  const isPublic = path === "/" || path.startsWith("/login") || path.startsWith("/auth") ||
    path.startsWith("/forgot-password") || path.startsWith("/privacy") || path.startsWith("/terms") || path === "/health" ||
    path === "/unsubscribe" || path === "/unsubscribe/one-click" || path === "/unsubscribe/updates" || path === "/unsubscribe/updates/one-click" || path === "/api/cron/alerts" || path === "/api/cron/boards" || path === "/api/cron/cv-replay" || path === "/api/trial/preview" || path === "/api/webhooks/telegram" ||
    // Beta join links shared in groups and friends' invite links: they keep the code, then send people to sign up.
    path === "/join" || path.startsWith("/join/") || path.startsWith("/invite/") || path.startsWith("/r/") ||
    // The install manifest and its icons: phones fetch them without a session.
    path === "/manifest.webmanifest" || path.startsWith("/app-icon/") ||
    // The Chrome extension's page and download: shared as a link with people not signed in yet.
    path === "/extension" || path === "/downloads/job-hunter-extension.zip";
  if (!data.user && !isPublic) {
    // API calls from the app's own pages and the Chrome extension get a status, not a sign-in page.
    if (path.startsWith("/api/hunt/") || path.startsWith("/api/extension/") || path.startsWith("/api/assistant/")) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    // A job shared to Job Hunter while signed out comes back to the share page after signing in.
    if (path === "/share") return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(`/share${request.nextUrl.search}`)}`, request.url));
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico|mp4)$).*)"],
};
