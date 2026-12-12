import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { verifyProviderApiKey } from "@/lib/ai/byok-router";
import { PROVIDER_INFO, isProvider, keyHint, modelAllowed, type Provider } from "@/lib/ai/providers";
import { anonClient } from "@/lib/supabase/anon";
import { UserError, type Ctx } from "./types";

/** The candidate's own AI keys are offered only where this flag is on. */
export const byokEnabled = () => process.env.BYOK_ENABLED === "1";

/** What the page may show about a connected key. The key itself is never read back. */
export type AiConnection = {
  provider: Provider;
  key_hint: string;
  default_model: string;
  is_valid: boolean;
  verified_at: string | null;
  updated_at: string;
};

export async function listAiConnections(ctx: Ctx): Promise<AiConnection[]> {
  const { data, error } = await ctx.supabase
    .from("user_ai_connections")
    .select("provider, key_hint, default_model, is_valid, verified_at, updated_at")
    .eq("user_id", ctx.userId)
    .order("provider");
  if (error) throw new Error("list AI connections: " + error.message);
  return (data ?? []) as AiConnection[];
}

type Deps = {
  verify?: typeof verifyProviderApiKey;
  anon?: SupabaseClient;
  cronSecret?: string;
};

/**
 * Check the key with the provider, then store it in Vault and record that it worked.
 * Returns the stored metadata; the key is never returned or logged.
 */
export async function saveAiConnection(
  ctx: Ctx,
  input: { provider: string; apiKey: string; model?: string },
  deps: Deps = {},
): Promise<AiConnection> {
  if (!isProvider(input.provider)) throw new UserError("Choose a provider.");
  const provider = input.provider;
  const model = (input.model ?? "").trim() || PROVIDER_INFO[provider].defaultModel;
  if (!modelAllowed(provider, model)) throw new UserError("Choose one of the models offered for this provider.");
  const apiKey = input.apiKey.trim();
  if (!apiKey) throw new UserError("Paste your API key.");

  const check = await (deps.verify ?? verifyProviderApiKey)({ provider, apiKey, model });
  if (!check.ok) throw new UserError(check.error);

  const saved = await ctx.supabase.rpc("upsert_user_ai_connection", {
    p_provider: provider, p_api_key: apiKey, p_key_hint: keyHint(apiKey), p_default_model: model,
  });
  if (saved.error) {
    if (/account is being deleted/.test(saved.error.message)) throw saved.error;
    throw new Error("save AI connection failed");
  }

  // The key just worked; record when. Without the server secret the key is still saved, unverified.
  const secret = deps.cronSecret ?? process.env.CRON_SECRET;
  if (secret && secret.length >= 32) {
    const marked = await (deps.anon ?? anonClient()).rpc("cron_record_ai_connection_check", {
      p_secret: secret, p_user_id: ctx.userId, p_provider: provider, p_valid: true,
    });
    if (marked.error) console.error("[ai key check not recorded]", marked.error.code ?? "error");
  }
  const rows = await listAiConnections(ctx);
  const row = rows.find((r) => r.provider === provider);
  if (!row) throw new Error("saved AI connection not found");
  return row;
}

export async function deleteAiConnection(ctx: Ctx, provider: string): Promise<boolean> {
  if (!isProvider(provider)) throw new UserError("Choose a provider.");
  const { data, error } = await ctx.supabase.rpc("delete_user_ai_connection", { p_provider: provider });
  if (error) throw new Error("delete AI connection: " + error.message);
  return data === true;
}
