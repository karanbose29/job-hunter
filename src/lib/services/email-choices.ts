import type { SupabaseClient } from "@supabase/supabase-js";
import type { Ctx } from "./types";

/**
 * Update and partner offer emails (privacy notice, "Emails we send you"). Both are on unless the
 * candidate turns them off. Any sender of these emails must check `mayEmail` for each recipient
 * and send with `marketingLinks`, so every one carries the one-click unsubscribe. Account emails
 * and alerts do not use this.
 */
export type EmailKind = "update" | "offer";
export type EmailChoices = { updates: boolean; offers: boolean };
export const DEFAULT_CHOICES: EmailChoices = { updates: true, offers: true };

export async function getEmailChoices(ctx: Ctx): Promise<EmailChoices> {
  const res = await ctx.supabase.from("email_choices").select("updates, offers").eq("user_id", ctx.userId).maybeSingle();
  if (res.error) throw new Error("load email choices: " + res.error.message);
  return (res.data as EmailChoices | null) ?? DEFAULT_CHOICES;
}

export async function saveEmailChoices(ctx: Ctx, c: EmailChoices) {
  const res = await ctx.supabase.rpc("save_email_choices", { p_updates: c.updates, p_offers: c.offers });
  if (res.error) throw new Error("save email choices: " + res.error.message);
}

export const mayEmail = (c: EmailChoices, kind: EmailKind) => (kind === "update" ? c.updates : c.offers);

/** The links for an update or offer email: the footer link, and the one-click address for the List-Unsubscribe header. */
export function marketingLinks(appUrl: string, token: string) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) throw new Error("bad unsubscribe token");
  const base = appUrl.replace(/\/+$/, "");
  return { unsubscribeUrl: `${base}/unsubscribe/updates?t=${token}`, oneClickUrl: `${base}/unsubscribe/updates/one-click?t=${token}` };
}

/** The footer every update and offer email ends with. */
export function marketingFooter(unsubscribeUrl: string) {
  const line = "You get this because you have a Job Hunter account. Stop update and offer emails:";
  return {
    text: `${line} ${unsubscribeUrl}`,
    html: `<p style="color:#666;font-size:12px">${line} <a href="${unsubscribeUrl}">unsubscribe</a>. Account emails and alerts you turned on still arrive.</p>`,
  };
}

export async function unsubscribeMarketing(anon: SupabaseClient, token: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return false;
  const res = await anon.rpc("unsubscribe_marketing", { p_token: token });
  if (res.error) throw new Error("unsubscribe: " + res.error.message);
  return res.data === true;
}
