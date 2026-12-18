"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { disconnectTelegram, newTelegramLink, setDailyBrief } from "@/lib/services/messaging";
import { UserError } from "@/lib/services/types";

const BACK = "/account";

export type ConnectState = { link?: string; error?: string };

/** Make a one-time link for the bot. Shown on the page, never put in the address. */
export async function connectTelegramAction(): Promise<ConnectState> {
  const { supabase, user } = await requireUser();
  try {
    return { link: await newTelegramLink({ supabase, userId: user.id }) };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    console.error("[telegram link failed]", e instanceof Error ? e.message.slice(0, 120) : "unknown");
    return { error: "Something went wrong. Please try again." };
  }
}

export async function dailyBriefAction(fd: FormData) {
  const { supabase, user } = await requireUser();
  const on = fd.get("on") === "1";
  await runAction(BACK, on ? "Daily briefing on. It arrives on Telegram at 9 am when something needs you." : "Daily briefing off.",
    () => setDailyBrief({ supabase, userId: user.id }, on));
}

export async function disconnectTelegramAction() {
  const { supabase, user } = await requireUser();
  await runAction(BACK, "Telegram disconnected. Job Hunter won't message that chat again.", () => disconnectTelegram({ supabase, userId: user.id }));
}
