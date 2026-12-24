import "server-only";
import { anonClient } from "@/lib/supabase/anon";
import type { Provider } from "./providers";

/** What a call on Job Hunter's AI was for, and the run units it took from the candidate's allowance. */
export type AiKind = "prepare" | "adapt" | "cv_build" | "cv_improve" | "cv_read" | "test" | "assistant";
export type Meter = { kind: AiKind; units: number };
export type CallRecord = Meter & { provider: Provider; model: string; ok: boolean; input: number | null; output: number | null };

/**
 * Record one call for /admin's AI use (hosted_ai_calls: no user id, only counts). Never throws: a
 * failure here is logged and the run goes on.
 */
export async function recordHostedCall(r: CallRecord): Promise<void> {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret || secret.length < 32) return;
    const { error } = await anonClient().rpc("hosted_record_call", {
      p_secret: secret, p_kind: r.kind, p_provider: r.provider, p_model: r.model,
      p_units: r.units, p_input: r.input, p_output: r.output, p_ok: r.ok,
    });
    if (error) console.error("[ai call not recorded]", error.code ?? "error");
  } catch {
    console.error("[ai call not recorded]", "client");
  }
}
