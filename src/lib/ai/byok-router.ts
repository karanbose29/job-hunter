import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { anonClient } from "@/lib/supabase/anon";
import { redact } from "@/lib/redact";
import { captureServerAi } from "@/lib/posthog-server";
import { HOSTED, hostedEngine, hostedKeyFor, type HostedEngine } from "./hosted";
import { recordHostedCall, type Meter } from "./hosted-usage";
import { parseImportedResult } from "./handoff";
import { PROVIDER_INFO, modelAllowed, type Provider } from "./providers";

/**
 * Route C, candidate's own key ("bring your own key"). The candidate connects their own Gemini,
 * OpenAI, Anthropic or OpenRouter key; their usage is billed to them by that provider, never to
 * Job Hunter. Keys live in Supabase Vault and are read on the server only, through
 * get_user_ai_secret with the cron secret. Plain fetch, no provider SDKs.
 *
 * A reply goes through the same parser as a reply pasted into the handoff panel
 * (parseImportedResult), so later steps cannot tell the two routes apart.
 */

/** The key is missing, or the server is not set up to read it. Nothing was sent to the provider. */
export class ByokConfigurationError extends Error {}

export type ByokFailure = "auth" | "quota" | "model" | "timeout" | "network" | "refused" | "bad_response" | "upstream";

const FRIENDLY: Record<ByokFailure, string> = {
  auth: "The provider rejected this key. Check it was copied in full and is still active.",
  quota: "The provider says this key is out of quota or rate limited. Check your plan or try again later.",
  model: "The provider does not offer this model to this key. Choose another model.",
  timeout: "The provider did not answer in time. Try again.",
  network: "Could not reach the provider. Try again.",
  refused: "The model declined to answer this request.",
  bad_response: "The provider's reply was empty or not in the expected form.",
  upstream: "The provider returned an error. Try again later.",
};

/** The provider call failed. `message` is safe to show; `detail` is redacted and safe to log. */
export class ByokProviderError extends Error {
  /** Tokens the provider says it used, when it answered but the answer could not be used (it is still billed). */
  usage: Usage | null = null;
  constructor(readonly kind: ByokFailure, readonly status: number | null, readonly detail: string) {
    super(FRIENDLY[kind]);
  }
}

/** Tokens one call used, as the provider reports them. Output includes thinking, which is billed as output. */
export type Usage = { input: number; output: number };

type Fetcher = typeof fetch;

/** Remove the key and anything that looks like a key or personal data from text before it leaves this module. */
export function scrub(text: string, apiKey?: string): string {
  let out = text;
  const key = apiKey?.trim();
  if (key && key.length >= 8) {
    out = out.split(key).join("[key]");
    // Providers often echo a masked form that keeps the start and the last few characters.
    out = out.split(key.slice(0, 12)).join("[key]").split(key.slice(-12)).join("[key]");
  }
  return redact(out);
}

function failureFor(status: number, body: string): ByokFailure {
  const b = body.toLowerCase();
  if (status === 401 || status === 403) return "auth";
  if (status === 429 || status === 402) return "quota";
  if (status === 404) return "model";
  // Gemini reports a bad key as 400 API_KEY_INVALID.
  if (status === 400 && /api[_ ]?key/.test(b) && /invalid|not valid/.test(b)) return "auth";
  if (status === 400 && /model/.test(b) && /not (found|exist|supported|available)|not a valid model|invalid model|unknown model/.test(b)) return "model";
  return "upstream";
}

type Built = { url: string; init: RequestInit };
type Prompt = { systemPrompt: string; userPrompt: string; jsonSchema?: Record<string, unknown>; maxTokens: number; json: boolean; thinkingLevel?: string; noThinking?: boolean };

/** Only Flash-Lite models take a thinking budget of 0; others refuse it or think anyway. */
const canSkipThinking = (provider: Provider, model: string) => provider === "gemini" && /flash-lite/.test(model);

/** The HTTP request for one provider. Keys go in headers only, never in the URL. */
export function buildRequest(provider: Provider, model: string, apiKey: string, p: Prompt): Built {
  const key = apiKey.trim();
  switch (provider) {
    case "gemini":
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        init: {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: p.systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: p.userPrompt }] }],
            generationConfig: {
              maxOutputTokens: p.maxTokens,
              ...(p.noThinking && canSkipThinking(provider, model) ? { thinkingConfig: { thinkingBudget: 0 } }
                : p.thinkingLevel ? { thinkingConfig: { thinkingLevel: p.thinkingLevel } } : {}),
              ...(p.json ? { responseMimeType: "application/json" } : {}),
              ...(p.json && p.jsonSchema ? { responseJsonSchema: p.jsonSchema } : {}),
            },
          }),
        },
      };
    case "openai":
    case "openrouter":
      return {
        url: provider === "openai" ? "https://api.openai.com/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions",
        init: {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${key}`,
            ...(provider === "openrouter" ? { "x-title": "Job Hunter" } : {}),
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: p.systemPrompt },
              { role: "user", content: p.userPrompt },
            ],
            max_completion_tokens: p.maxTokens,
            ...(p.json
              ? p.jsonSchema
                ? { response_format: { type: "json_schema", json_schema: { name: "reply", schema: p.jsonSchema } } }
                : { response_format: { type: "json_object" } }
              : {}),
          }),
        },
      };
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/messages",
        init: {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21" },
          // Current Claude models reject assistant prefill, so JSON comes from the instruction
          // (and the schema, when given) and the tolerant parser.
          body: JSON.stringify({
            model,
            max_tokens: p.maxTokens,
            system: p.json ? `${p.systemPrompt}\n\nReply with only one JSON object and no other text.` : p.systemPrompt,
            messages: [{ role: "user", content: p.userPrompt }],
            output_config: {
              effort: "low",
              ...(p.json && p.jsonSchema ? { format: { type: "json_schema", schema: p.jsonSchema } } : {}),
            },
          }),
        },
      };
  }
}

type Reply = { text: string; model: string | null; usage: Usage | null };

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

/** The tokens from a provider's success response, or null when it does not say. */
export function readUsage(provider: Provider, body: unknown): Usage | null {
  const b = (body ?? {}) as Record<string, unknown>;
  switch (provider) {
    case "gemini": {
      const u = b.usageMetadata as Record<string, unknown> | undefined;
      return u ? { input: n(u.promptTokenCount), output: n(u.candidatesTokenCount) + n(u.thoughtsTokenCount) } : null;
    }
    case "openai":
    case "openrouter": {
      const u = b.usage as Record<string, unknown> | undefined;
      return u ? { input: n(u.prompt_tokens), output: n(u.completion_tokens) } : null;
    }
    case "anthropic": {
      const u = b.usage as Record<string, unknown> | undefined;
      return u ? { input: n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens), output: n(u.output_tokens) } : null;
    }
  }
}

/** The text and the model that answered, from a provider's success response. */
export function readReply(provider: Provider, body: unknown): Reply {
  const b = (body ?? {}) as Record<string, unknown>;
  const usage = readUsage(provider, body);
  const fail = (why: string): never => {
    const e = new ByokProviderError(why === "refused" ? "refused" : "bad_response", 200, why);
    e.usage = usage;
    throw e;
  };
  switch (provider) {
    case "gemini": {
      const cand = (b.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] | undefined)?.[0];
      if (!cand) fail((b.promptFeedback as { blockReason?: string } | undefined)?.blockReason ? "refused" : "no candidates");
      if (cand!.finishReason === "SAFETY" || cand!.finishReason === "PROHIBITED_CONTENT") fail("refused");
      const text = (cand!.content?.parts ?? []).filter((x) => !x.thought).map((x) => x.text ?? "").join("");
      return { text, model: typeof b.modelVersion === "string" ? b.modelVersion : null, usage };
    }
    case "openai":
    case "openrouter": {
      const choice = (b.choices as { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[] | undefined)?.[0];
      if (!choice) fail("no choices");
      if (choice!.message?.refusal || choice!.finish_reason === "content_filter") fail("refused");
      return { text: choice!.message?.content ?? "", model: typeof b.model === "string" ? b.model : null, usage };
    }
    case "anthropic": {
      if (b.stop_reason === "refusal") fail("refused");
      const text = ((b.content as { type: string; text?: string }[] | undefined) ?? [])
        .filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
      return { text, model: typeof b.model === "string" ? b.model : null, usage };
    }
  }
}

/** The provider's own short code for an error, such as UNAVAILABLE. Its free text is never logged. */
const errorCode = (raw: string) => /"(?:status|type|code)"\s*:\s*"([A-Za-z_]{1,40})"/.exec(raw)?.[1] ?? "no code";

/** Waits before trying again when the provider is overloaded (any 5xx). Such a reply is not billed. */
const RETRY_WAITS = [1000, 3000];

async function sendWithRetry(...args: Parameters<typeof send>): Promise<Reply> {
  for (let i = 0; ; i++) {
    try {
      return await send(...args);
    } catch (e) {
      const overloaded = e instanceof ByokProviderError && e.kind === "upstream" && (e.status ?? 0) >= 500;
      if (!overloaded || i >= RETRY_WAITS.length) throw e;
      await new Promise((r) => setTimeout(r, RETRY_WAITS[i]));
    }
  }
}

/** Send one request. Every failure becomes a ByokProviderError with nothing of the key in it. */
async function send(provider: Provider, built: Built, apiKey: string, timeoutMs: number, fetcher: Fetcher): Promise<Reply> {
  let res: Response;
  try {
    res = await fetcher(built.url, { ...built.init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    if (name === "TimeoutError" || name === "AbortError") throw new ByokProviderError("timeout", null, "timed out");
    throw new ByokProviderError("network", null, scrub(e instanceof Error ? e.message : "fetch failed", apiKey));
  }
  const raw = await res.text().catch(() => "");
  if (!res.ok) console.error("[ai provider error]", provider, res.status, errorCode(raw));
  if (!res.ok) throw new ByokProviderError(failureFor(res.status, raw), res.status, scrub(`HTTP ${res.status}: ${raw.slice(0, 400)}`, apiKey));
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new ByokProviderError("bad_response", res.status, "not JSON");
  }
  return readReply(provider, body);
}

export type ByokDeps = { anon?: SupabaseClient; cronSecret?: string; fetcher?: Fetcher };

/** The candidate's decrypted key, read with the cron secret. Never logged, never returned to a browser. */
async function loadKey(userId: string, provider: Provider, deps: ByokDeps): Promise<string> {
  const secret = deps.cronSecret ?? process.env.CRON_SECRET;
  if (!secret || secret.length < 32) throw new ByokConfigurationError("AI keys cannot be used: the server is not configured.");
  const anon = deps.anon ?? anonClient();
  const { data, error } = await anon.rpc("get_user_ai_secret", { p_secret: secret, p_user_id: userId, p_provider: provider });
  if (error) throw new ByokConfigurationError("AI keys cannot be used: " + redact(error.message));
  if (typeof data !== "string" || data.trim() === "") throw new ByokConfigurationError(`No ${PROVIDER_INFO[provider].label.replace(/ \(.*\)$/, "")} key is connected.`);
  return data;
}

export type ByokCompletion = {
  provider: Provider;
  /** The model the provider says answered (it may name a dated version), else the one asked for. */
  model: string;
  raw: string;
  /** The same result the handoff panel's paste-back produces. */
  parsed: ReturnType<typeof parseImportedResult>;
  /** Tokens used, when the provider says. */
  usage?: Usage | null;
};

type CompletionInput = {
  provider: Provider;
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  jsonSchema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  /** Gemini only: how much the model reasons first. Left to the model when not set. */
  thinkingLevel?: string;
  /** Ask Gemini Flash-Lite not to think, as thinking is billed as output. Ignored by other models. */
  noThinking?: boolean;
  /** The candidate this call is for, so PostHog AI Observability can attribute it to the same person as the app's events. */
  userId?: string;
  /** Groups the calls of one run into one PostHog trace (a new one per call when not given), and names the step. */
  trace?: { traceId?: string; spanName?: string };
};

/**
 * PostHog AI Observability records each model call as an $ai_generation. The prompts here carry a candidate's CV
 * and profile, and the privacy notice does not list PostHog as receiving them, so by default only metadata is sent
 * (model, provider, tokens, latency, errors) and NOT $ai_input / $ai_output_choices. Set this to true to also send
 * the prompt and reply text. https://posthog.com/docs/ai-observability/privacy-mode
 */
const CAPTURE_AI_CONTENT = false;
/**
 * Run one prompt on the candidate's own key and parse the reply as a handoff result.
 * Throws ByokConfigurationError when no usable key is stored, ByokProviderError when the call fails.
 */
export async function runByokCompletion(input: CompletionInput & { userId: string }, deps: ByokDeps = {}): Promise<ByokCompletion> {
  const model = input.model ?? PROVIDER_INFO[input.provider].defaultModel;
  if (!modelAllowed(input.provider, model)) throw new ByokConfigurationError("This model is not offered for this provider.");
  return complete(input, model, await loadKey(input.userId, input.provider, deps), deps, "own_key");
}

/**
 * The same on Job Hunter's own key, on the provider and model chosen on /admin (or `engine`, which the
 * claim names). The caller claims the run first: that is what limits spending, and checks consent.
 */
export async function runHostedCompletion(
  input: Pick<CompletionInput, "systemPrompt" | "userPrompt" | "maxTokens" | "thinkingLevel" | "noThinking" | "userId" | "trace"> & { engine?: HostedEngine; meter?: Meter },
  deps: Pick<ByokDeps, "fetcher"> & { record?: typeof recordHostedCall } = {},
): Promise<ByokCompletion> {
  const engine = input.engine ?? await hostedEngine();
  const key = process.env.HOSTED_AI_ENABLED === "1" ? hostedKeyFor(engine.provider) : null;
  if (!key) throw new ByokConfigurationError("Job Hunter's AI is not set up.");
  const gemini = engine.provider === "gemini";
  // Each call is recorded for /admin's AI use, priced by the model asked for, whether or not it worked.
  const record = (ok: boolean, usage: Usage | null | undefined) => input.meter
    ? (deps.record ?? recordHostedCall)({ ...input.meter, provider: engine.provider, model: engine.model, ok, input: usage?.input ?? null, output: usage?.output ?? null })
    : Promise.resolve();
  let reply: ByokCompletion;
  try {
    reply = await complete({
    systemPrompt: input.systemPrompt, userPrompt: input.userPrompt, provider: engine.provider,
    // Thinking levels are Gemini's; other providers use their own defaults.
    thinkingLevel: gemini && !input.noThinking ? input.thinkingLevel ?? HOSTED.thinkingLevel : undefined,
    noThinking: input.noThinking,
    maxTokens: input.maxTokens ?? HOSTED.maxTokens, timeoutMs: HOSTED.timeoutMs,
    userId: input.userId, trace: { spanName: input.meter?.kind, ...input.trace },
  }, engine.model, key, deps, "hosted");
  } catch (e) {
    await record(false, e instanceof ByokProviderError ? e.usage : null);
    throw e;
  }
  await record(true, reply.usage);
  return reply;
}

/** Run one model call and record it in PostHog AI Observability, whether it worked or not. Never changes the outcome. */
async function complete(input: CompletionInput, model: string, apiKey: string, deps: ByokDeps, route: "own_key" | "hosted"): Promise<ByokCompletion> {
  const started = Date.now();
  const record = (extra: Record<string, unknown>) => captureServerAi(input.userId, "$ai_generation", {
    $ai_trace_id: input.trace?.traceId ?? randomUUID(),
    // One run is one trace and the app has no conversation, so there is no session to group traces into.
    $ai_session_id: null,
    $ai_span_name: input.trace?.spanName,
    $ai_model: model,
    $ai_provider: input.provider,
    $ai_max_tokens: input.maxTokens ?? 8000,
    $ai_latency: (Date.now() - started) / 1000,
    ai_key_source: route,
    ...(CAPTURE_AI_CONTENT ? { $ai_input: [{ role: "system", content: input.systemPrompt }, { role: "user", content: input.userPrompt }] } : {}),
    ...extra,
  });
  try {
    const reply = await completeCall(input, model, apiKey, deps);
    await record({
      $ai_model: reply.model,
      $ai_input_tokens: reply.usage?.input,
      $ai_output_tokens: reply.usage?.output,
      $ai_is_error: false,
      ...(CAPTURE_AI_CONTENT ? { $ai_output_choices: [{ role: "assistant", content: reply.raw }] } : {}),
    });
    return reply;
  } catch (e) {
    // Only the failure kind is sent: the provider's own text is never logged here either.
    const usage = e instanceof ByokProviderError ? e.usage : null;
    await record({
      $ai_input_tokens: usage?.input,
      $ai_output_tokens: usage?.output,
      $ai_is_error: true,
      $ai_error: e instanceof ByokProviderError ? e.kind : e instanceof ByokConfigurationError ? "configuration" : "unexpected",
      $ai_http_status: e instanceof ByokProviderError ? e.status ?? undefined : undefined,
    });
    throw e;
  }
}

async function completeCall(input: CompletionInput, model: string, apiKey: string, deps: ByokDeps): Promise<ByokCompletion> {
  const ask = (noThinking: boolean) => sendWithRetry(input.provider, buildRequest(input.provider, model, apiKey, {
    systemPrompt: input.systemPrompt, userPrompt: input.userPrompt, jsonSchema: input.jsonSchema,
    maxTokens: input.maxTokens ?? 8000, json: true, thinkingLevel: input.thinkingLevel, noThinking,
  }), apiKey, input.timeoutMs ?? 25_000, deps.fetcher ?? fetch);
  const noThinking = !!input.noThinking && canSkipThinking(input.provider, model);
  const reply = await ask(noThinking).catch((e) => {
    // Google's pages do not say every Flash-Lite model takes a budget of 0. If this one refuses it, use its default.
    if (noThinking && e instanceof ByokProviderError && e.status === 400 && /thinking/i.test(e.detail)) return ask(false);
    throw e;
  });
  if (!reply.text.trim()) {
    const e = new ByokProviderError("bad_response", 200, "empty reply");
    e.usage = reply.usage;
    throw e;
  }
  return { provider: input.provider, model: reply.model ?? model, raw: reply.text, parsed: parseImportedResult(reply.text), usage: reply.usage };
}

/**
 * Check a key before it is saved: one tiny request (a few output tokens) with a 10-second limit.
 * The key stays in memory and is never logged. Billed by the provider to the key's owner.
 */
export async function verifyProviderApiKey(
  input: { provider: Provider; apiKey: string; model?: string },
  deps: { fetcher?: Fetcher; timeoutMs?: number } = {},
): Promise<{ ok: true; resolvedModel: string } | { ok: false; error: string }> {
  const model = input.model ?? PROVIDER_INFO[input.provider].defaultModel;
  if (!modelAllowed(input.provider, model)) return { ok: false, error: "This model is not offered for this provider." };
  const key = input.apiKey.trim();
  if (key.length < 8 || key.length > 500 || /\s/.test(key)) return { ok: false, error: "That does not look like an API key. Paste the whole key." };
  const built = buildRequest(input.provider, model, key, {
    systemPrompt: "You are a connection check.", userPrompt: "Reply with the word OK.", maxTokens: 16, json: false,
  });
  try {
    // Hitting the token limit still proves the key and model work, so any success response counts.
    const reply = await send(input.provider, built, key, deps.timeoutMs ?? 10_000, deps.fetcher ?? fetch);
    return { ok: true, resolvedModel: reply.model ?? model };
  } catch (e) {
    if (e instanceof ByokProviderError) {
      // A short or refused answer still means the key and model work.
      if (e.kind === "bad_response" || e.kind === "refused") return { ok: true, resolvedModel: model };
      return { ok: false, error: e.message };
    }
    return { ok: false, error: FRIENDLY.upstream };
  }
}
