import "server-only";
import { telegramDeepLink, telegramEnabled } from "@/lib/telegram";
import { UserError, type Ctx } from "./types";

/** A candidate's chat on a messaging app, as Settings shows it. */
export type MessagingLink = { provider: "telegram" | "whatsapp"; connected_at: string | null; daily_brief_enabled: boolean; pending: boolean };

export async function getTelegramLink(ctx: Ctx): Promise<MessagingLink | null> {
  const res = await ctx.supabase.from("user_messaging_links").select("provider, external_chat_id, connected_at, daily_brief_enabled, link_expires_at")
    .eq("user_id", ctx.userId).eq("provider", "telegram").maybeSingle();
  if (res.error) throw new Error("load telegram link: " + res.error.message);
  const r = res.data as { provider: "telegram"; external_chat_id: string | null; connected_at: string | null; daily_brief_enabled: boolean; link_expires_at: string | null } | null;
  if (!r) return null;
  return { provider: r.provider, connected_at: r.external_chat_id ? r.connected_at : null, daily_brief_enabled: r.daily_brief_enabled,
    pending: !r.external_chat_id && !!r.link_expires_at && new Date(r.link_expires_at) > new Date() };
}

/** A new link that opens the bot and links this account, valid for 15 minutes. */
export async function newTelegramLink(ctx: Ctx): Promise<string> {
  if (!telegramEnabled()) throw new UserError("Telegram is not available yet.");
  const res = await ctx.supabase.rpc("messaging_new_link", { p_provider: "telegram" });
  if (res.error) throw new Error("new telegram link: " + res.error.message);
  const link = telegramDeepLink(String(res.data));
  if (!link) throw new UserError("Telegram is not available yet.");
  return link;
}

export async function setDailyBrief(ctx: Ctx, on: boolean) {
  const res = await ctx.supabase.from("user_messaging_links").update({ daily_brief_enabled: on, updated_at: new Date().toISOString() })
    .eq("user_id", ctx.userId).eq("provider", "telegram").select("id");
  if (res.error) throw new Error("save daily briefing: " + res.error.message);
  if (!res.data?.length) throw new UserError("Connect Telegram first.");
}

export async function disconnectTelegram(ctx: Ctx) {
  const res = await ctx.supabase.from("user_messaging_links").delete().eq("user_id", ctx.userId).eq("provider", "telegram");
  if (res.error) throw new Error("disconnect telegram: " + res.error.message);
}
