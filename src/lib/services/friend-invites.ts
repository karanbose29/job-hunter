import "server-only";
import { INSIDER_CONSENT, normaliseContactEmail, normaliseWhatsApp } from "@/lib/insiders";
import { REFERRAL_CAP, REFERRAL_RUNS } from "@/lib/credits";
import { UserError, type Ctx } from "./types";

/**
 * Friend invites and Job Hunter Insiders, both paid in one-time top-up runs
 * (migration 20270106100000_referrals_insiders.sql).
 */

export type InviteState = { code: string; paid: number; waiting: number; checking: number; cap: number; runs: number };

/** The candidate's link code (made the first time) and how their invites stand: counts only, never who. */
export async function getInviteState(ctx: Ctx): Promise<InviteState> {
  const [code, counts] = await Promise.all([ctx.supabase.rpc("my_referral_code"), ctx.supabase.rpc("my_referrals")]);
  if (code.error) throw new Error("load invite link: " + code.error.message);
  if (counts.error) throw new Error("load invites: " + counts.error.message);
  const c = (counts.data ?? {}) as Partial<InviteState>;
  return {
    code: String(code.data), paid: Number(c.paid) || 0, waiting: Number(c.waiting) || 0, checking: Number(c.checking) || 0,
    cap: Number(c.cap) || REFERRAL_CAP, runs: Number(c.runs) || REFERRAL_RUNS,
  };
}

export type Insider = { whatsapp: string; contact_email: string; agreed_at: string };

/** The candidate's Insiders row, if they are in, and when their 10 runs were given (once per account, ever). */
export async function getInsider(ctx: Ctx): Promise<{ insider: Insider | null; given: string | null }> {
  const [res, acc] = await Promise.all([
    ctx.supabase.from("insiders").select("whatsapp, contact_email, agreed_at").eq("user_id", ctx.userId).maybeSingle(),
    ctx.supabase.from("accounts").select("insider_bonus_at").eq("user_id", ctx.userId).maybeSingle(),
  ]);
  if (res.error) throw new Error("load Insiders: " + res.error.message);
  if (acc.error) throw new Error("load Insiders: " + acc.error.message);
  return { insider: (res.data as Insider | null) ?? null, given: (acc.data as { insider_bonus_at: string | null } | null)?.insider_bonus_at ?? null };
}

/** Join Insiders, or change the number or email. Returns whether the 10 runs were added now. */
export async function joinInsiders(ctx: Ctx, input: { whatsapp: unknown; email: unknown; agree: unknown }): Promise<{ bonusNow: boolean }> {
  if (input.agree !== "on" && input.agree !== true) throw new UserError(`To join, tick the box: "${INSIDER_CONSENT}"`);
  const whatsapp = normaliseWhatsApp(input.whatsapp);
  if (!whatsapp) throw new UserError("Enter your WhatsApp number. An Indian mobile can be 10 digits; for another country, start with + and the country code.");
  const email = normaliseContactEmail(input.email);
  if (!email) throw new UserError("Enter the email you want us to use.");
  const res = await ctx.supabase.rpc("join_insiders", { p_whatsapp: whatsapp, p_email: email });
  if (res.error) {
    if (/account is being deleted/.test(res.error.message)) throw new UserError("Your account is being deleted, so it cannot join Insiders.");
    throw new Error("join Insiders: " + res.error.message);
  }
  return { bonusNow: (res.data as { bonus_now?: boolean } | null)?.bonus_now === true };
}

/** Leave Insiders: the number and email are deleted. */
export async function leaveInsiders(ctx: Ctx): Promise<boolean> {
  const res = await ctx.supabase.rpc("leave_insiders");
  if (res.error) throw new Error("leave Insiders: " + res.error.message);
  return res.data === true;
}
