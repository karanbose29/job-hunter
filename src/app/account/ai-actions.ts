"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { PROVIDER_INFO, isProvider } from "@/lib/ai/providers";
import { byokEnabled, deleteAiConnection, saveAiConnection } from "@/lib/services/ai-connections";
import { hostedEnabled } from "@/lib/ai/hosted";
import { setHostedAgreed } from "@/lib/services/hunt";
import { UserError } from "@/lib/services/types";

// runAction adds ?ok= / ?err= to this path, so it carries no #fragment.
const BACK = "/account";
const name = (p: string) => (isProvider(p) ? PROVIDER_INFO[p].label.replace(/ \(.*\)$/, "") : "the provider");

/** Check and save the candidate's own key. The key is never echoed back, logged or put in a URL. */
export async function saveAiKeyAction(fd: FormData) {
  const { supabase, user } = await requireUser();
  const provider = String(fd.get("provider") ?? "");
  await runAction(BACK, () => `Connected ${name(provider)}. Your key works and is stored encrypted.`, async () => {
    if (!byokEnabled()) throw new UserError("Connecting your own AI key is not available yet.");
    await saveAiConnection({ supabase, userId: user.id }, {
      provider, apiKey: String(fd.get("api_key") ?? ""), model: String(fd.get("model") ?? ""),
    });
  });
}

export async function disconnectAiKeyAction(fd: FormData) {
  const { supabase, user } = await requireUser();
  const provider = String(fd.get("provider") ?? "");
  await runAction(BACK, () => `Disconnected ${name(provider)}. Its key was deleted.`, async () => {
    if (!(await deleteAiConnection({ supabase, userId: user.id }, provider))) throw new UserError("That key was already removed.");
  });
}

/** Agree to, or stop, profile facts being sent to Job Hunter's AI. */
export async function hostedAiAction(fd: FormData) {
  const { supabase, user } = await requireUser();
  const on = fd.get("on") === "1";
  await runAction(BACK, on ? "Job Hunter's AI is on." : "Job Hunter's AI is off. Nothing more is sent to it.", async () => {
    if (on && !(await hostedEnabled())) throw new UserError("Job Hunter's AI is not available yet.");
    await setHostedAgreed({ supabase, userId: user.id }, on);
  });
}
