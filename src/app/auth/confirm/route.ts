import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { PROVIDERS, isProvider } from "@/lib/auth-providers";
import { afterProviderSignIn } from "@/lib/auth/after-provider";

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
      const via = isProvider(params.get("via")) ? String(params.get("via")) : "email";
      await afterProviderSignIn(supabase, {
        get: (name) => request.cookies.get(name)?.value,
        delete: (name) => response.cookies.delete(name),
      }, via);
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
