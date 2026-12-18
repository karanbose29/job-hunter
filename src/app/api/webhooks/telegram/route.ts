import { appUrl } from "@/lib/supabase/anon";
import { handleTelegramUpdate, telegramEnabled, telegramSecretOk } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Telegram's webhook for Ask Job Hunter. Telegram sends the secret set with setWebhook in
 * X-Telegram-Bot-Api-Secret-Token; any other caller gets 401. Answers 200 once the update is
 * handled (or deliberately ignored), so Telegram does not send it again.
 */
export async function POST(req: Request) {
  if (!telegramSecretOk(req)) return Response.json({ ok: false }, { status: 401 });
  if (!telegramEnabled()) return Response.json({ ok: true, off: true });
  let update: unknown;
  try {
    update = await req.json();
  } catch {
    return Response.json({ ok: true, ignored: true });
  }
  try {
    const result = await handleTelegramUpdate(update, { appUrl: appUrl(new URL(req.url).origin) });
    return Response.json({ ok: true, result });
  } catch (e) {
    // Logged without ids or words. A 500 makes Telegram retry, which is what we want for a passing fault.
    console.error("[telegram webhook failed]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>").replace(/\d{5,}/g, "<n>").slice(0, 160) : "unknown");
    return Response.json({ ok: false }, { status: 500 });
  }
}
