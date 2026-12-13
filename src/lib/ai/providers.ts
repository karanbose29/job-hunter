/**
 * The AI providers a candidate can connect with their own key, and the models offered for each.
 * Model ids were checked against each provider's own model and deprecation pages on 12 Dec 2026:
 * Gemini 2.5 Flash shut down on 1 Dec 2026, and OpenAI retires GPT-4o and GPT-4o mini on
 * 14 Jan 2027, so neither is offered. OpenRouter accepts any model id it lists; the key check
 * confirms the id exists before anything is saved.
 */
export const PROVIDERS = ["gemini", "openai", "anthropic", "openrouter"] as const;
export type Provider = (typeof PROVIDERS)[number];

export type ProviderInfo = {
  label: string;
  defaultModel: string;
  models: { id: string; label: string }[];
  /** Free-form model ids are allowed (OpenRouter). */
  anyModel?: boolean;
  keyUrl: string;
  note?: string;
};

export const PROVIDER_INFO: Record<Provider, ProviderInfo> = {
  gemini: {
    label: "Gemini (free tier available)",
    defaultModel: "gemini-3.5-flash-lite",
    models: [
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (fastest)" },
      { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
    ],
    keyUrl: "https://aistudio.google.com/apikey",
    note: "On Gemini's free tier, Google may use what you send to improve its products. Use a key from a paid Google AI Studio project if you do not want that.",
  },
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-6-luna",
    models: [
      { id: "gpt-6-luna", label: "GPT-6 Luna (lower cost)" },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
    ],
    keyUrl: "https://platform.openai.com/api-keys",
  },
  anthropic: {
    label: "Anthropic",
    defaultModel: "claude-haiku-5-5",
    models: [
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (lower cost)" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    ],
    keyUrl: "https://platform.claude.com/settings/keys",
  },
  openrouter: {
    label: "OpenRouter",
    defaultModel: "google/gemini-3.5-flash-lite",
    models: [{ id: "google/gemini-3.5-flash-lite", label: "google/gemini-3.5-flash-lite" }],
    anyModel: true,
    keyUrl: "https://openrouter.ai/settings/keys",
  },
};

export const isProvider = (p: unknown): p is Provider => typeof p === "string" && (PROVIDERS as readonly string[]).includes(p);

/** Letters, digits and . _ : / - only, at most 120 characters. */
export const MODEL_ID = /^[A-Za-z0-9._:/-]{1,120}$/;

/** Whether a model may be used with a provider. */
export function modelAllowed(provider: Provider, model: string): boolean {
  const info = PROVIDER_INFO[provider];
  if (!MODEL_ID.test(model)) return false;
  return info.anyModel ? true : info.models.some((m) => m.id === model);
}

/** "Gemini 3.5 Flash-Lite", "OpenAI GPT-6 Luna": the connected provider and model as the candidate sees them. */
export function engineName(provider: Provider, model: string): string {
  const plain = (s: string) => s.replace(/ \(.*\)$/, "");
  const maker = plain(PROVIDER_INFO[provider].label);
  const name = plain(PROVIDER_INFO[provider].models.find((m) => m.id === model)?.label ?? model);
  return name.startsWith(maker) ? name : `${maker} ${name}`;
}

/** What the page shows instead of the key: the last four characters. */
export const keyHint = (apiKey: string) => "..." + apiKey.trim().slice(-4);
