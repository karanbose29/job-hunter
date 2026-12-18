import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { briefReply, briefSteps, helpReply, readSnapshot, type AssistantReply } from "@/lib/assistant-chat";
import { botStore, handleAssistantMessage, type AssistantDeps } from "@/lib/services/assistant-chat";
import { UserError } from "@/lib/services/types";
import { anonClient } from "@/lib/supabase/anon";

/**
 * The Telegram adapter for Ask Job Hunter. Telegram posts each message to /api/webhooks/telegram;
 * this links chats, passes linked ones to the shared brain, and sends the answer back. Off unless
 * TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and TELEGRAM_BOT_USERNAME are all set.
 */

export const telegramEnabled = () => !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_WEBHOOK_SECRET && process.env.TELEGRAM_BOT_USERNAME);
export const telegramBotUsername = () => process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, "").trim() || null;
/** The link that opens the bot with the one-time code: Telegram sends "/start <code>" for the candidate. */
export const telegramDeepLink = (code: string, bot = telegramBotUsername()) => (bot ? `https://t.me/${bot}?start=${code}` : null);

/** Whether a webhook call carries our secret (constant-time). False when no secret is set. */
export function telegramSecretOk(req: Request, secret = process.env.TELEGRAM_WEBHOOK_SECRET): boolean {
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("x-telegram-bot-api-secret-token") ?? "");
  const want = Buffer.from(secret);
  return got.length === want.length && timingSafeEqual(got, want);
}

const update = z.object({
  message: z.object({
    chat: z.object({ id: z.number().int(), type: z.string() }),
    text: z.string().max(4096).optional(),
  }).optional(),
}).passthrough();

export type Send = (chatId: string, text: string, keyboard?: string[]) => Promise<void>;

/** Telegram's sendMessage, as plain text, with the shortcuts as a keyboard. Throws on failure. */
export function telegramSender(token = process.env.TELEGRAM_BOT_TOKEN, fetcher: typeof fetch = fetch): Send {
  return async (chatId, text, keyboard) => {
    if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
    const res = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId, text: text.slice(0, 4096), link_preview_options: { is_disabled: true },
        ...(keyboard?.length ? { reply_markup: { keyboard: [keyboard.slice(0, 2), keyboard.slice(2, 4)].filter((r) => r.length).map((r) => r.map((t) => ({ text: t }))), resize_keyboard: true } } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // The token is in the address, so nothing from the request is logged.
    if (!res.ok) throw new Error(`telegram sendMessage ${res.status}`);
  };
}

/** A reply as one Telegram message: the answer, then each card with its link. */
export function renderForTelegram(r: AssistantReply, appUrl: string): string {
  const lines = r.cards.map((c) => {
    const title = c.kind === "contact" ? c.name : c.kind === "job" ? `${c.title}, ${c.company}` : c.title;
    return `• ${title}\n  ${c.detail}\n  ${appUrl}${c.href}`;
  });
  return [r.replyText, ...lines].join("\n\n");
}

const NOT_LINKED = (appUrl: string) => `This chat isn't linked to Job Hunter yet. Open ${appUrl}/account#channels, choose Connect Telegram, and tap the link it gives you.`;

export type TelegramDeps = { anon?: SupabaseClient; secret?: string; send?: Send; appUrl: string; assistant?: AssistantDeps };

function cronSecret(d: { secret?: string }) {
  const s = d.secret ?? process.env.CRON_SECRET;
  if (!s || s.length < 32) throw new Error("CRON_SECRET is not set");
  return s;
}

/** Handle one update from Telegram. Only private chats with text are answered; everything else is ignored. */
export async function handleTelegramUpdate(raw: unknown, d: TelegramDeps): Promise<"ignored" | "linked" | "expired" | "invalid" | "unlinked" | "not_linked" | "answered"> {
  const parsed = update.safeParse(raw);
  const msg = parsed.success ? parsed.data.message : undefined;
  if (!msg || msg.chat.type !== "private" || !msg.text) return "ignored";
  const chatId = String(msg.chat.id);
  const text = msg.text.trim();
  const anon = d.anon ?? anonClient();
  const secret = cronSecret(d);
  // A failed send is logged, not retried: by then the link or the messages are saved, and Telegram
  // sending the update again would link nothing ("That link didn't work") or answer twice.
  const post = d.send ?? telegramSender();
  const send: Send = (id, text, keys) => post(id, text, keys).catch((e) => { console.error("[telegram send failed]", e instanceof Error ? e.message.slice(0, 80) : "unknown"); });
  const keyboard = helpReply().quickReplies;

  const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/i.exec(text);
  if (start?.[1]) {
    const res = await anon.rpc("bot_link_chat", { p_secret: secret, p_provider: "telegram", p_code: start[1], p_chat_id: chatId });
    if (res.error) throw new Error("link chat: " + res.error.message);
    const status = res.data as "linked" | "expired" | "invalid";
    if (status === "linked") await send(chatId, `Linked. Ask me what's due today, what's stalled, or who you know at a company. Send /stop to unlink this chat.`, keyboard);
    else if (status === "expired") await send(chatId, `That link has expired. Open ${d.appUrl}/account#channels and choose Connect Telegram again.`);
    else await send(chatId, `That link didn't work. Open ${d.appUrl}/account#channels and choose Connect Telegram for a new one.`);
    return status;
  }
  if (/^\/stop(?:@\w+)?$/i.test(text)) {
    const res = await anon.rpc("bot_unlink_chat", { p_secret: secret, p_provider: "telegram", p_chat_id: chatId });
    if (res.error) throw new Error("unlink chat: " + res.error.message);
    await send(chatId, res.data ? "Unlinked. Job Hunter won't message this chat again." : "This chat wasn't linked.");
    return "unlinked";
  }

  const who = await anon.rpc("bot_chat_user", { p_secret: secret, p_provider: "telegram", p_chat_id: chatId });
  if (who.error) throw new Error("find chat: " + who.error.message);
  const userId = who.data as string | null;
  if (!userId) {
    await send(chatId, NOT_LINKED(d.appUrl));
    return "not_linked";
  }
  try {
    const reply = await handleAssistantMessage({ userId, text, channel: "telegram" }, botStore(userId, "telegram", { anon, secret }), d.assistant);
    await send(chatId, renderForTelegram(reply, d.appUrl), reply.quickReplies);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    await send(chatId, e.message);
  }
  return "answered";
}

/**
 * The morning briefing for chats that turned it on: today's list, once a day (India date). Called by
 * the alerts cron. Chats with nothing due get nothing. One chat's failure does not stop the others.
 */
export async function sendTelegramDailyBriefings(d: { anon?: SupabaseClient; secret?: string; send?: Send; appUrl: string; limit?: number; now?: Date }) {
  const anon = d.anon ?? anonClient();
  const secret = cronSecret(d);
  const send = d.send ?? telegramSender();
  const claimed = await anon.rpc("claim_messaging_briefs", { p_secret: secret, p_provider: "telegram", p_limit: d.limit ?? 50 });
  if (claimed.error) throw new Error("claim briefings: " + claimed.error.message);
  const rows = (claimed.data ?? []) as { user_id: string; chat_id: string }[];
  let sent = 0, empty = 0, failed = 0;
  for (const r of rows) {
    try {
      const snap = await anon.rpc("bot_assistant_snapshot", { p_secret: secret, p_user: r.user_id });
      if (snap.error) throw new Error(snap.error.code ?? "snapshot");
      const s = readSnapshot(snap.data);
      if (briefSteps(s, d.now).length === 0) { empty++; continue; }
      const reply = briefReply(s, d.now);
      await send(r.chat_id, `Good morning. ${renderForTelegram(reply, d.appUrl)}`, reply.quickReplies);
      sent++;
    } catch (e) {
      console.error("[telegram briefing failed]", e instanceof Error ? e.message.slice(0, 80) : "unknown");
      failed++;
    }
  }
  return { claimed: rows.length, sent, empty, failed };
}
