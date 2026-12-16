import type { HostedEngine } from "@/lib/ai/hosted-copy";
import { engineName, isProvider, modelAllowed, PROVIDER_INFO, PROVIDERS, type Provider } from "@/lib/ai/providers";

/** One choice in /admin's "Change AI" list: a provider and one of its offered models. */
export type EngineOption = { value: string; label: string; provider: Provider; model: string; keySet: boolean };

export function engineOptions(keys: Record<Provider, boolean>): EngineOption[] {
  return PROVIDERS.flatMap((p) => PROVIDER_INFO[p].models.map((m) => ({
    value: `${p} ${m.id}`, provider: p, model: m.id, keySet: keys[p],
    label: `${engineName(p, m.id)}${keys[p] ? "" : " (no key)"}`,
  })));
}

/**
 * What was chosen: "provider model" from the list, or for OpenRouter any model id it lists, typed in
 * the box. Null when it is not something Job Hunter can use.
 */
export function parseEngineChoice(choice: unknown, openRouterModel?: unknown): HostedEngine | null {
  const [provider, model] = typeof choice === "string" ? choice.split(" ") : [];
  if (!isProvider(provider) || !model) return null;
  const typed = typeof openRouterModel === "string" ? openRouterModel.trim() : "";
  const chosen = provider === "openrouter" && typed ? typed : model;
  return modelAllowed(provider, chosen) ? { provider, model: chosen } : null;
}
