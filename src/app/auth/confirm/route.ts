import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// Landing page for the link in Supabase's sign-up confirmation email.
// Handles both link styles Supabase can send: a PKCE `code`, or a `token_hash` + `type`.
// The destination is fixed, so the link cannot be used to redirect anywhere else.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  const supabase = await createClient();

  let ok = false;
  if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && type) {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  }

  if (ok) return NextResponse.redirect(new URL("/profile", request.url));

  // Supabase sends `error_code` when the link itself was rejected, e.g. it expired or a newer
  // email replaced it. A `code` that fails to exchange means the email was confirmed, but in a
  // different browser from the one used to sign up, so the user only needs to sign in.
  const message =
    params.get("error_code") || params.get("error") || (!code && !tokenHash)
      ? { err: "This link has expired or was replaced by a newer email. Use the link in the newest email, or create the account again." }
      : { ok: "Your email is confirmed. Please sign in." };
  const [key, text] = Object.entries(message)[0];
  return NextResponse.redirect(new URL(`/login?${key}=${encodeURIComponent(text)}`, request.url));
}
