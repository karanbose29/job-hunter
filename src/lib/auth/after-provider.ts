import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { JOIN_COOKIE, readJoinCookie } from "@/lib/beta";
import { INVITE_COOKIE, normaliseInviteCode } from "@/lib/invites";
import { FRIEND_COOKIE, normaliseFriendCode } from "@/lib/insiders";
import { trackEvent } from "@/lib/analytics-server";
import { isNewSignUp } from "@/lib/analytics";

type Jar = { get(name: string): string | undefined; delete(name: string): void };

/**
 * After a Google or LinkedIn sign-in: record a new account's sign-up, and use the beta /join group
 * group, invite and friend's invite this browser opened (email sign-ups carry both already). Each is kept only on an
 * account made in the last day, by the database; the cookies have done their job either way.
 */
export async function afterProviderSignIn(supabase: SupabaseClient, jar: Jar, via: string) {
  const { data: { user } } = await supabase.auth.getUser();
  if (user && isNewSignUp(user, via)) {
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
  const friend = normaliseFriendCode(jar.get(FRIEND_COOKIE));
  if (friend) {
    await supabase.rpc("claim_referral", { p_code: friend });
    jar.delete(FRIEND_COOKIE);
  }
}
