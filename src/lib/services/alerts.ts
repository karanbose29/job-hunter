import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { digestTotal, EMPTY_DIGEST, renderDigestEmail, withoutJobs, type Digest } from "@/lib/alerts/digest";
import type { Sender } from "@/lib/alerts/email";
import { todayInIndia } from "@/lib/dates";
import { sourcesEnabled } from "./sources";
import { must, UserError, type Ctx } from "./types";

export type AlertSettings = {
  email_enabled: boolean; frequency: "daily" | "weekly"; weekday: number;
  include_tasks: boolean; include_follow_ups: boolean; include_jobs: boolean; last_sent_at: string | null;
};
export type Delivery = { id: string; period: string; status: "sending" | "sent" | "failed" | "skipped"; detail: string | null; counts: Record<string, number>; created_at: string };

export const DEFAULT_SETTINGS: AlertSettings = { email_enabled: false, frequency: "weekly", weekday: 1, include_tasks: true, include_follow_ups: true, include_jobs: true, last_sent_at: null };
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
/** Whether email alerts can be sent at all on this deployment. */
export const alertEmailEnabled = () => process.env.ALERTS_EMAIL_ENABLED === "1" && !!process.env.RESEND_API_KEY;

export async function getAlertSettings(ctx: Ctx): Promise<AlertSettings> {
  const res = await ctx.supabase.from("alert_settings").select("*").eq("user_id", ctx.userId).maybeSingle();
  if (res.error) throw new Error("load alert settings: " + res.error.message);
  return (res.data as AlertSettings | null) ?? DEFAULT_SETTINGS;
}

const settingsInput = z.object({
  email_enabled: z.boolean(), frequency: z.enum(["daily", "weekly"]), weekday: z.number().int().min(1).max(7),
  include_tasks: z.boolean(), include_follow_ups: z.boolean(), include_jobs: z.boolean(),
});

export async function saveAlertSettings(ctx: Ctx, input: z.input<typeof settingsInput>) {
  const parsed = settingsInput.safeParse(input);
  if (!parsed.success) throw new UserError("Choose how often and what to include.");
  const v = parsed.data;
  if (v.email_enabled && !v.include_tasks && !v.include_follow_ups && !v.include_jobs) throw new UserError("Choose at least one thing to include, or turn email alerts off.");
  const res = await ctx.supabase.rpc("save_alert_settings", {
    p_email_enabled: v.email_enabled, p_frequency: v.frequency, p_weekday: v.weekday, p_tasks: v.include_tasks, p_follow_ups: v.include_follow_ups, p_jobs: v.include_jobs,
  });
  if (res.error) throw new Error("save alert settings: " + res.error.message);
}

/** What needs the signed-in candidate now (the same digest the email uses). */
export async function myDigest(ctx: Ctx): Promise<Digest> {
  const d = (must(await ctx.supabase.rpc("my_alert_digest"), "load digest") as Digest | null) ?? EMPTY_DIGEST(todayInIndia());
  return sourcesEnabled() ? d : withoutJobs(d);
}

export async function recentDeliveries(ctx: Ctx): Promise<Delivery[]> {
  return must(await ctx.supabase.from("alert_deliveries").select("id, period, status, detail, counts, created_at").eq("user_id", ctx.userId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(10), "load deliveries") as Delivery[];
}

export async function unsubscribe(anon: SupabaseClient, token: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return false;
  const res = await anon.rpc("unsubscribe_alerts", { p_token: token });
  if (res.error) throw new Error("unsubscribe: " + res.error.message);
  return res.data === true;
}

/**
 * The scheduled run: claim today's due digests (at most `limit`), email each, and record the
 * outcome. Runs with the public key and the cron secret only; the database decides what is due.
 */
export async function runAlerts(o: { anon: SupabaseClient; secret: string; send: Sender; appUrl: string; limit?: number; jobs?: boolean }) {
  const claimed = await o.anon.rpc("claim_alert_digests", { p_secret: o.secret, p_limit: o.limit ?? 50 });
  if (claimed.error) throw new Error("claim digests: " + claimed.error.message);
  const rows = (claimed.data ?? []) as { delivery_id: string; email: string; unsubscribe_token: string; frequency: "daily" | "weekly"; digest: Digest }[];
  let sent = 0, failed = 0, skipped = 0;
  const record = async (id: string, status: "sent" | "failed" | "skipped", detail: string) => {
    const rec = await o.anon.rpc("record_alert_delivery", { p_secret: o.secret, p_delivery: id, p_status: status, p_detail: detail });
    if (rec.error) throw new Error("record delivery: " + rec.error.message);
  };
  for (const r of rows) {
    const digest = o.jobs === false ? withoutJobs(r.digest) : r.digest;
    // Only new jobs, and job discovery is off: nothing to send.
    if (digestTotal(digest) === 0) { await record(r.delivery_id, "skipped", "Nothing new"); skipped++; continue; }
    const unsubscribeUrl = `${o.appUrl}/unsubscribe?t=${r.unsubscribe_token}`;
    const mail = renderDigestEmail(digest, { appUrl: o.appUrl, unsubscribeUrl, frequency: r.frequency });
    const out = await o.send({ to: r.email, ...mail, unsubscribeUrl, oneClickUrl: `${o.appUrl}/unsubscribe/one-click?t=${r.unsubscribe_token}` });
    await record(r.delivery_id, out.ok ? "sent" : "failed", out.ok ? "Sent" : out.error);
    if (out.ok) sent++; else failed++;
  }
  return { claimed: rows.length, sent, failed, skipped };
}
