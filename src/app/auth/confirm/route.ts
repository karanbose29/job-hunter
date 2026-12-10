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

  const target = ok
    ? new URL("/profile", request.url)
    : new URL(`/login?ok=${encodeURIComponent("Your email may already be confirmed. Please sign in.")}`, request.url);
  return NextResponse.redirect(target);
}
