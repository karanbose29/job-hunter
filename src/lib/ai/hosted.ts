import "server-only";
import { cache } from "react";
import { anonClient } from "@/lib/supabase/anon";
import { HOSTED_DEFAULT, type HostedEngine } from "./hosted-copy";
import { engineName, isProvider, modelAllowed, PROVIDERS, type Provider } from "./providers";

export { HOSTED_DEFAULT, hostedCopy, type HostedCopy, type HostedEngine } from "./hosted-copy";

/**
 * Job Hunter's own AI key: candidates prepare applications with no setup and Job Hunter pays.
 * Off unless HOSTED_AI_ENABLED is 1 and the key for the provider chosen on /admin is set. Every key
 * must belong to a paid account: on free tiers a provider may use what is sent, and the pages tell
 * candidates it does not. Spending is limited in the database (hosted_claim_run).
 */
export const HOSTED = {
  // Gemini only. This model barely thinks unless asked, and then misses instructions such as keeping
  // the tense. Thinking is billed as output and counts towards maxTokens, so the limit and the wait are longer.
  thinkingLevel: "MEDIUM",
  // Building a CV only rewords the candidate's own lines and each sentence is checked against them,
  // so it uses the least thinking this model has. It cannot be turned off completely.
  cvThinkingLevel: "MINIMAL",
  // Claude, when chosen on /admin. On evals/cases.ts (18 Dec 2026) Haiku 5.5 had no problems the eval scores in 26
  // drafts at medium and 2 in 13 at low, for about US$0.002 a package. A candidate's own key stays low.
  claudeEffort: "medium",
  // Building a CV only rewords, as above.
  cvClaudeEffort: "low",
  maxTokens: 12_000,
  timeoutMs: 60_000,
} as const;

/** The server setting that holds each provider's key for Job Hunter's AI. */
export const HOSTED_KEY_ENV: Record<Provider, string> = {
  gemini: "HOSTED_GEMINI_API_KEY",
  openai: "HOSTED_OPENAI_API_KEY",
  anthropic: "HOSTED_ANTHROPIC_API_KEY",
  openrouter: "HOSTED_OPENROUTER_API_KEY",
};

export const hostedKeyFor = (p: Provider) => process.env[HOSTED_KEY_ENV[p]]?.trim() || null;
/** Which providers have a key set, for /admin. */
export const hostedKeysSet = () => Object.fromEntries(PROVIDERS.map((p) => [p, hostedKeyFor(p) !== null])) as Record<Provider, boolean>;

/** A provider and model as stored, or null when the row is not one Job Hunter can use. */
export function readEngine(v: unknown): HostedEngine | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || !isProvider(o.provider) || typeof o.model !== "string" || !modelAllowed(o.provider, o.model)) return null;
  return { provider: o.provider, model: o.model };
}

/** The provider and model in use now, once per request. If it cannot be read, Gemini as before. */
export const hostedEngine = cache(async (): Promise<HostedEngine> => {
  // Without a database (unit tests, a build with no settings) it is Gemini, as it always was.
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return HOSTED_DEFAULT;
  try {
    const { data, error } = await anonClient().rpc("hosted_engine");
    if (error) throw new Error(error.message);
    return readEngine(data) ?? HOSTED_DEFAULT;
  } catch (e) {
    console.error("[hosted engine]", e instanceof Error ? e.message : "unknown");
    return HOSTED_DEFAULT;
  }
});

export const hostedEngineName = (e: HostedEngine) => engineName(e.provider, e.model);

/** Whether Job Hunter's AI can be used now: switched on, and the chosen provider's key set. */
export async function hostedEnabled(): Promise<boolean> {
  if (process.env.HOSTED_AI_ENABLED !== "1") return false;
  return hostedKeyFor((await hostedEngine()).provider) !== null;
}

/**
 * Whether a candidate can have Job Hunter's AI read their CV again when the rules seem to have missed jobs
 * (src/lib/services/cv-read-again.ts). Off unless HOSTED_CV_READ_ENABLED is 1 as well as Job Hunter's AI.
 */
export const cvReadEnabled = async (): Promise<boolean> => process.env.HOSTED_CV_READ_ENABLED === "1" && await hostedEnabled();
