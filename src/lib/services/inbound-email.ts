import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchPosting, rolesFor } from "@/lib/fit/match";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { redact } from "@/lib/redact";
import {
  aliasFor, extractJobs, gmailVerification, inboundAddress, isGmailForwardingConfirmation, jobSender, withResendBody,
  type InboundEmail,
} from "@/lib/sources/inbound-email";
import { maybe, type Ctx } from "./types";

/** Forwarded job alerts. Off unless INBOUND_EMAIL_ENABLED=1 (the address and the webhook). */
export const inboundEnabled = () => process.env.INBOUND_EMAIL_ENABLED === "1";

/** How long a Gmail confirmation code is shown on Find jobs. */
export const VERIFICATION_HOURS = 24;

export type IngestResult =
  | { kind: "verification"; stored: boolean }
  | { kind: "jobs"; extracted: number; inserted: number }
  | { kind: "ignored"; reason: "no_recipient" | "unknown_recipient" | "not_a_job_alert" | "no_body" };

type Deps = {
  anon: SupabaseClient;
  /** CRON_SECRET: the database functions check it. */
  cronSecret: string;
  /** Fetches a Resend email body when the webhook sent only metadata. */
  fetchResendBody?: (emailId: string) => Promise<unknown>;
};

type Resolved = { user_id: string; profile_version: string | null; data: unknown; preferences: unknown } | null;

/** Read one forwarded email: store a Gmail confirmation code, or add the jobs an alert lists. */
export async function ingestEmail(input: InboundEmail, deps: Deps): Promise<IngestResult> {
  const alias = aliasFor(input);
  if (!alias) return { kind: "ignored", reason: "no_recipient" };
  const who = await deps.anon.rpc("inbound_resolve", { p_secret: deps.cronSecret, p_alias: alias });
  if (who.error) throw new Error("resolve alias: " + redact(who.error.message));
  const user = who.data as Resolved;
  if (!user) return { kind: "ignored", reason: "unknown_recipient" };

  let email = input;
  if (email.resendEmailId) {
    if (!deps.fetchResendBody) return { kind: "ignored", reason: "no_body" };
    email = withResendBody(email, await deps.fetchResendBody(email.resendEmailId));
  }
  if (!email.html && !email.text) return { kind: "ignored", reason: "no_body" };

  if (isGmailForwardingConfirmation(email)) {
    const { code, url } = gmailVerification(email);
    if (!code && !url) return { kind: "verification", stored: false };
    const rec = await deps.anon.rpc("inbound_record_verification", { p_secret: deps.cronSecret, p_user: user.user_id, p_code: code, p_url: url });
    if (rec.error) throw new Error("record verification: " + redact(rec.error.message));
    return { kind: "verification", stored: true };
  }

  if (!jobSender(email)) return { kind: "ignored", reason: "not_a_job_alert" };
  const jobs = extractJobs(email);
  if (jobs.length === 0) return { kind: "jobs", extracted: 0, inserted: 0 };

  // Match against the approved profile, as the Find jobs page does. Without one, the page matches later.
  const profile = user.profile_version ? (() => {
    const data = profileDataSchema.safeParse(user.data);
    const prefs = preferencesSchema.safeParse(user.preferences);
    return data.success && prefs.success ? { data: data.data, prefs: { ...prefs.data, desired_roles: rolesFor(prefs.data, data.data) } } : null;
  })() : null;
  const items = jobs.map((j) => {
    if (!profile) return j;
    const m = matchPosting({ title: j.title, location: j.location, workplace: j.workplace, compensation: null, text: null }, profile.data, profile.prefs);
    return { ...j, match: m, match_level: m.level };
  });
  const rec = await deps.anon.rpc("inbound_record_jobs", {
    p_secret: deps.cronSecret, p_user: user.user_id, p_message_id: email.messageId,
    p_profile_version: profile ? user.profile_version : null, p_items: items,
  });
  if (rec.error) throw new Error("record jobs: " + redact(rec.error.message));
  return { kind: "jobs", extracted: jobs.length, inserted: (rec.data as number) ?? 0 };
}

/** Resend's received-email API (the webhook carries no body). */
export function resendBodyFetcher(apiKey: string, fetcher: typeof fetch = fetch) {
  return async (emailId: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(emailId)) throw new Error("bad email id");
    const res = await fetcher(`https://api.resend.com/emails/receiving/${emailId}`, {
      headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000), cache: "no-store",
    });
    if (!res.ok) throw new Error(`fetch received email: ${res.status}`);
    return res.json();
  };
}

export type InboundSetup = {
  address: string;
  verification: { code: string | null; confirm_url: string | null; received_at: string } | null;
};

/** The candidate's forwarding address, and a Gmail confirmation code received in the last day. */
export async function getInboundSetup(ctx: Ctx): Promise<InboundSetup | null> {
  const account = maybe(await ctx.supabase.from("accounts").select("inbound_alias").eq("user_id", ctx.userId).maybeSingle(), "load alias") as { inbound_alias: string } | null;
  if (!account?.inbound_alias) return null;
  const since = new Date(Date.now() - VERIFICATION_HOURS * 3600_000).toISOString();
  const v = maybe(await ctx.supabase.from("inbound_verifications").select("code, confirm_url, received_at")
    .eq("user_id", ctx.userId).gte("received_at", since).maybeSingle(), "load verification") as InboundSetup["verification"];
  return { address: inboundAddress(account.inbound_alias), verification: v };
}

/** A Gmail filter file (Settings → Filters → Import) forwarding job alerts to this address. */
export function gmailFilterXml(address: string, senders: readonly string[], now = new Date()): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&apos;").replace(/"/g, "&quot;");
  const updated = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  return `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns='http://www.w3.org/2005/Atom' xmlns:apps='http://schemas.google.com/apps/2006'>
  <title>Mail Filters</title>
  <id>tag:mail.google.com,2008:filters:job-hunter</id>
  <updated>${updated}</updated>
  <author><name>Job Hunter</name></author>
  <entry>
    <category term='filter'></category>
    <title>Mail Filter</title>
    <id>tag:mail.google.com,2008:filter:job-hunter-alerts</id>
    <updated>${updated}</updated>
    <content></content>
    <apps:property name='from' value='${esc(senders.join(" OR "))}'/>
    <apps:property name='forwardTo' value='${esc(address)}'/>
    <apps:property name='sizeOperator' value='s_sl'/>
    <apps:property name='sizeUnit' value='s_smb'/>
  </entry>
</feed>
`;
}
