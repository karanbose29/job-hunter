import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { JOIN_COOKIE, JOIN_COOKIE_DAYS, normaliseJoinSource } from "@/lib/beta";

/**
 * A beta join link, such as /join/pm-jobs-bengaluru, shared in a WhatsApp group. Keeps the group's
 * name in a cookie for 30 days, so /admin can show which groups bring people, then sends them to
 * sign up (or on to the app, if already signed in).
 */
export async function join(request: NextRequest, group: string) {
  const source = normaliseJoinSource(group);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  // The address the browser used (as in /auth/confirm), so the cookie set here is sent on the next page.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  const to = new URL(data.user ? "/dashboard" : "/login?from=join", host ? `${proto}://${host}` : request.url);
  const response = NextResponse.redirect(to);
  if (source && !data.user) {
    response.cookies.set(JOIN_COOKIE, source, {
      httpOnly: true, sameSite: "lax", secure: proto === "https", path: "/", maxAge: JOIN_COOKIE_DAYS * 86_400,
    });
  }
  return response;
}
