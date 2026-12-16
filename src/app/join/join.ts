import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { JOIN_COOKIE, JOIN_COOKIE_DAYS, normaliseInviteCode, normaliseJoinSource, writeJoinCookie } from "@/lib/beta";

/**
 * A beta join link, such as /join/pm-jobs-bengaluru or /join?code=FRIENDS, shared in a WhatsApp
 * group. Keeps the group name and code in a cookie for 30 days, so they reach the new account
 * whichever way the person signs up, then sends them to sign up (or on, if already signed in).
 */
export async function join(request: NextRequest, group: string) {
  const info = { source: normaliseJoinSource(group), code: normaliseInviteCode(request.nextUrl.searchParams.get("code")) };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  // The address the browser used (as in /auth/confirm), so the cookie set here is sent on the next page.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  const to = new URL(data.user ? "/waiting" : "/login?from=join", host ? `${proto}://${host}` : request.url);
  const response = NextResponse.redirect(to);
  if (info.source || info.code) {
    response.cookies.set(JOIN_COOKIE, writeJoinCookie(info), {
      httpOnly: true, sameSite: "lax", secure: proto === "https", path: "/", maxAge: JOIN_COOKIE_DAYS * 86_400,
    });
  }
  return response;
}
