import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { JOIN_COOKIE, readJoinCookie } from "@/lib/beta";
import { INVITE_COOKIE, normaliseInviteCode } from "@/lib/invites";
import { trackEvent } from "@/lib/analytics-server";

type Jar = { get(name: string): string | undefined; delete(name: string): void };

/**
 * After a Google or LinkedIn sign-in: record a new account's sign-up, and use the beta /join group
 * and invite this browser opened (email sign-ups carry both already). Each is kept only on an
 * account made in the last day, by the database; the cookies have done their job either way.
 */
export async function afterProviderSignIn(supabase: SupabaseClient, jar: Jar, via: string) {
  const { data: { user } } = await supabase.auth.getUser();
  // An account made in the last hour is a sign-up; an older one is just signing in again.
  if (user && Date.now() - new Date(user.created_at).getTime() < 60 * 60 * 1000) {
    await trackEvent({ supabase, userId: user.id }, "signup_completed", { via });
  }
  const source = readJoinCookie(jar.get(JOIN_COOKIE));
  if (source) {
    await supabase.rpc("claim_join_source", { p_source: source });
    jar.delete(JOIN_COOKIE);
  }
  const invite = normaliseInviteCode(jar.get(INVITE_COOKIE));
  if (invite) {
    await supabase.rpc("redeem_invite", { p_code: invite });
    jar.delete(INVITE_COOKIE);
  }
}
