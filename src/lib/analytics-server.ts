import "server-only";
import { after } from "next/server";
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { optedOut, posthogHost, sessionRecordingEnabled, type AnalyticsEvent, type EventProps } from "@/lib/analytics";

/**
 * Did an admin mark this account as a test account (accounts.is_test)? False when it cannot be read,
 * for example before the test-accounts migration is applied. The candidate can read their own row.
 */
export async function isTestAccount(supabase: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("accounts").select("is_test").eq("user_id", userId).maybeSingle();
    return !error && (data as { is_test?: boolean } | null)?.is_test === true;
  } catch {
    return false;
  }
}

/**
 * Send a product event for a signed-in account to PostHog, after the response has gone, so it never
 * slows or breaks the action. Skipped when PostHog is off, when the request carried Global Privacy
 * Control or Do Not Track, for admin accounts (so testing never counts), or outside a request
 * (tests, scripts). The account is named by its id only, and tagged test_account (true or false) so
 * PostHog can leave out the accounts an admin marked as test accounts.
 */
export async function trackEvent(ctx: { supabase: SupabaseClient; userId: string }, event: AnalyticsEvent, props: EventProps = {}) {
  const userId = ctx.userId;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!sessionRecordingEnabled() || !key || !userId) return;
  try {
    const h = await headers();
    if (optedOut({ gpc: h.get("sec-gpc"), dnt: h.get("dnt") })) return;
    if ((await ctx.supabase.rpc("is_admin")).data === true) return;
    const test = await isTestAccount(ctx.supabase, userId);
    after(async () => {
      try {
        await fetch(`${posthogHost()}/i/v0/e/`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ api_key: key, event, distinct_id: userId, properties: { ...props, $lib: "job-hunter-server", $set: { test_account: test } }, timestamp: new Date().toISOString() }),
          signal: AbortSignal.timeout(3000),
        });
      } catch { /* not sent: never an error for the candidate */ }
    });
  } catch { /* outside a request: nothing to send */ }
}
