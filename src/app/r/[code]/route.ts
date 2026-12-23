import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { FRIEND_COOKIE, FRIEND_COOKIE_DAYS, normaliseFriendCode } from "@/lib/insiders";

export const dynamic = "force-dynamic";

/**
 * A candidate's invite link, /r/<code>, shared with a friend. Keeps the code in a cookie for 30 days
 * so sign-up can record who invited them (the database checks the code and pays out only when the
 * friend approves a profile), then sends them to sign up, or on to the app if already signed in.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/r/[code]">) {
  const code = normaliseFriendCode((await ctx.params).code);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  // The address the browser used (as in /join), so the cookie set here is sent on the next page.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  const to = new URL(data.user ? "/dashboard" : "/login?from=friend", host ? `${proto}://${host}` : request.url);
  const response = NextResponse.redirect(to);
  if (!data.user && code) {
    response.cookies.set(FRIEND_COOKIE, code, { httpOnly: true, sameSite: "lax", secure: proto === "https", path: "/", maxAge: FRIEND_COOKIE_DAYS * 86_400 });
  }
  return response;
}
