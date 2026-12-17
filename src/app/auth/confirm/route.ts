import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { PROVIDERS, isProvider } from "@/lib/auth-providers";
import { JOIN_COOKIE, readJoinCookie } from "@/lib/beta";
import { INVITE_COOKIE, normaliseInviteCode } from "@/lib/invites";
import { trackEvent } from "@/lib/analytics-server";

// Landing page for the links in Supabase's emails (sign-up confirmation and password reset),
// and the return from Google or LinkedIn sign-in (`via=<provider>`, with a PKCE `code`).
// Handles both link styles Supabase can send: a PKCE `code`, or a `token_hash` + `type`.
// Destinations are fixed (profile, or the reset form), so the link cannot redirect anywhere else.
/** The address the browser used (e.g. 127.0.0.1 in development), so cookies set here are sent on the next page. */
function here(request: NextRequest, path: string) {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  return new URL(path, host ? `${proto}://${host}` : request.url);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  const isReset = type === "recovery" || params.get("next") === "/reset-password";
  const supabase = await createClient();

  let ok = false;
  if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && type) {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  }

  if (ok) {
    const response = NextResponse.redirect(here(request, isReset ? "/reset-password" : "/profile"));
    if (!isReset) {
      // An account made in the last hour is a sign-up; an older one is just signing in again.
      const { data: { user } } = await supabase.auth.getUser();
      if (user && Date.now() - new Date(user.created_at).getTime() < 60 * 60 * 1000) {
        await trackEvent({ supabase, userId: user.id }, "signup_completed", { via: isProvider(params.get("via")) ? String(params.get("via")) : "email" });
      }
    }
    // A beta /join link's group reaches Google and LinkedIn accounts here (email sign-ups carried it
    // already). Kept only on an account made in the last day; the cookie has done its job either way.
    const source = readJoinCookie(request.cookies.get(JOIN_COOKIE)?.value);
    if (source) {
      await supabase.rpc("claim_join_source", { p_source: source });
      response.cookies.delete(JOIN_COOKIE);
    }
    // The same for a beta invite: its bonus, once, for an account made in the last day (email
    // sign-ups used it already, so this changes nothing for them).
    const invite = normaliseInviteCode(request.cookies.get(INVITE_COOKIE)?.value);
    if (invite) {
      await supabase.rpc("redeem_invite", { p_code: invite });
      response.cookies.delete(INVITE_COOKIE);
    }
    return response;
  }

  if (isReset) {
    // Reset links are single-use, expire after an hour, and must be opened in the browser that asked for them.
    const err = "This reset link has expired, was already used, or was opened in a different browser. Request a new one below, and open it in this browser.";
    return NextResponse.redirect(here(request, `/forgot-password?err=${encodeURIComponent(err)}`));
  }

  const via = params.get("via");
  if (isProvider(via)) {
    const err = `Sign-in with ${PROVIDERS[via]} was cancelled or did not finish. Please try again, or use your email and password.`;
    return NextResponse.redirect(here(request, `/login?err=${encodeURIComponent(err)}`));
  }

  // Supabase sends `error_code` when the link itself was rejected, e.g. it expired or a newer
  // email replaced it. A `code` that fails to exchange means the email was confirmed, but in a
  // different browser from the one used to sign up, so the user only needs to sign in.
  const message =
    params.get("error_code") || params.get("error") || (!code && !tokenHash)
      ? { err: "This link has expired or was replaced by a newer email. Use the link in the newest email, or create the account again." }
      : { ok: "Your email is confirmed. Please sign in." };
  const [key, text] = Object.entries(message)[0];
  return NextResponse.redirect(here(request, `/login?${key}=${encodeURIComponent(text)}`));
}
