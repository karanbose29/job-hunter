import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { JOIN_COOKIE, JOIN_COOKIE_DAYS, normaliseJoinSource } from "@/lib/beta";
import { INVITE_COOKIE, INVITE_COOKIE_DAYS, normaliseInviteCode } from "@/lib/invites";

/**
 * A beta join link, such as /join/pm-jobs-bengaluru shared in a WhatsApp group, or a personal
 * invite, /invite/<code>, sent from /admin. Keeps the group's name and the invite code in cookies
 * for 30 days, so sign-up can record the group and give the invite's bonus, then sends them to
 * sign up (or on to the app, if already signed in).
 */
export async function join(request: NextRequest, group: string, personalCode = "") {
  const source = normaliseJoinSource(group);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  // The address the browser used (as in /auth/confirm), so the cookie set here is sent on the next page.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  const personal = normaliseInviteCode(personalCode);
  const to = new URL(data.user ? "/dashboard" : `/login?from=${personal ? "invite" : "join"}`, host ? `${proto}://${host}` : request.url);
  const response = NextResponse.redirect(to);
  if (data.user) return response;
  const cookie = { httpOnly: true, sameSite: "lax" as const, secure: proto === "https", path: "/" };
  if (source) response.cookies.set(JOIN_COOKIE, source, { ...cookie, maxAge: JOIN_COOKIE_DAYS * 86_400 });
  // A group link made on /admin gives a bonus too; a plain /join link only records the group.
  const invite = personal || (source && (await supabase.rpc("invite_group_active", { p_code: source })).data === true ? source : "");
  if (invite) response.cookies.set(INVITE_COOKIE, invite, { ...cookie, maxAge: INVITE_COOKIE_DAYS * 86_400 });
  return response;
}
