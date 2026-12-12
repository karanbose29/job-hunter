import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { ByokConfigurationError, ByokProviderError, buildRequest, runByokCompletion, scrub, verifyProviderApiKey } from "@/lib/ai/byok-router";
import { parseImportedResult } from "@/lib/ai/handoff";
import { PROVIDERS, PROVIDER_INFO, keyHint, modelAllowed, type Provider } from "@/lib/ai/providers";
import { redact } from "@/lib/redact";

const SAMPLE = readFileSync("fixtures/sample-ai-reply.json", "utf8");
const KEYS: Record<Provider, string> = {
  gemini: "AIzaSyTESTKEY1234567890abcdefghijk",
  openai: "sk-proj-TESTKEY1234567890abcdefWXYZ",
  anthropic: "sk-ant-api03-TESTKEY1234567890abcdQRST",
  openrouter: "sk-or-v1-TESTKEY1234567890abcdefLMNO",
};
const SECRET = "s".repeat(40);

/** What each provider returns on success, carrying `text` as the model's reply. */
function success(provider: Provider, text: string, model = "served-model") {
  switch (provider) {
    case "gemini": return { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], modelVersion: model };
    case "openai":
    case "openrouter": return { model, choices: [{ message: { role: "assistant", content: text }, finish_reason: "stop" }] };
    case "anthropic": return { model, stop_reason: "end_turn", content: [{ type: "text", text }] };
  }
}

function fakeFetch(status: number, body: unknown) {
  return vi.fn<typeof fetch>(async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

/** A stand-in for the public-key client: only get_user_ai_secret is called. */
function fakeAnon(key: string | null, error: { message: string } | null = null) {
  const rpc = vi.fn(async () => ({ data: key, error }));
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

const prompt = { userId: "00000000-0000-4000-8000-0000000000aa", systemPrompt: "SYSTEM", userPrompt: "USER" };

describe("request formatting", () => {
  it("gemini: key in a header, JSON mode, system instruction, model in the path", () => {
    const { url, init } = buildRequest("gemini", "gemini-3.5-flash-lite", ` ${KEYS.gemini} `, { systemPrompt: "S", userPrompt: "U", maxTokens: 100, json: true });
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
    expect(url).not.toContain(KEYS.gemini);
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe(KEYS.gemini);
    const body = JSON.parse(init.body as string);
    expect(body.generationConfig).toEqual({ maxOutputTokens: 100, responseMimeType: "application/json" });
    expect(body.systemInstruction.parts[0].text).toBe("S");
    expect(body.contents).toEqual([{ role: "user", parts: [{ text: "U" }] }]);
  });

  it("openai and openrouter: bearer key, json_object mode, chat messages", () => {
    for (const p of ["openai", "openrouter"] as const) {
      const { url, init } = buildRequest(p, PROVIDER_INFO[p].defaultModel, KEYS[p], { systemPrompt: "S", userPrompt: "U", maxTokens: 50, json: true });
      expect(url).toBe(p === "openai" ? "https://api.openai.com/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions");
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEYS[p]}`);
      const body = JSON.parse(init.body as string);
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(body.messages).toEqual([{ role: "system", content: "S" }, { role: "user", content: "U" }]);
      expect(body.max_completion_tokens).toBe(50);
    }
  });

  it("a JSON schema switches OpenAI to json_schema and Gemini to responseJsonSchema", () => {
    const schema = { type: "object", properties: { a: { type: "string" } }, required: ["a"], additionalProperties: false };
    const o = JSON.parse(buildRequest("openai", "gpt-6-luna", KEYS.openai, { systemPrompt: "S", userPrompt: "U", maxTokens: 1, json: true, jsonSchema: schema }).init.body as string);
    expect(o.response_format).toEqual({ type: "json_schema", json_schema: { name: "reply", schema } });
    const g = JSON.parse(buildRequest("gemini", "gemini-3.6-flash", KEYS.gemini, { systemPrompt: "S", userPrompt: "U", maxTokens: 1, json: true, jsonSchema: schema }).init.body as string);
    expect(g.generationConfig.responseJsonSchema).toEqual(schema);
  });

  it("anthropic: x-api-key, current API version, JSON instruction, no prefill and no sampling fields", () => {
    const { url, init } = buildRequest("anthropic", "claude-haiku-5-5", KEYS.anthropic, { systemPrompt: "S", userPrompt: "U", maxTokens: 900, json: true });
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const h = init.headers as Record<string, string>;
    expect(h["x-api-key"]).toBe(KEYS.anthropic);
    expect(h["anthropic-version"]).toBe("2026-10-21");
    const body = JSON.parse(init.body as string);
    expect(body.system).toContain("only one JSON object");
    expect(body.messages).toEqual([{ role: "user", content: "U" }]);
    expect(body).not.toHaveProperty("temperature");
    expect(body.output_config).toEqual({ effort: "low" });
  });
});

describe("runByokCompletion", () => {
  for (const provider of PROVIDERS) {
    it(`${provider}: reads the key with the cron secret and parses the reply exactly as a pasted reply`, async () => {
      const anon = fakeAnon(KEYS[provider]);
      const fetcher = fakeFetch(200, success(provider, "```json\n" + SAMPLE + "\n```"));
      const out = await runByokCompletion({ ...prompt, provider }, { anon: anon.client, cronSecret: SECRET, fetcher });
      expect(anon.rpc).toHaveBeenCalledWith("get_user_ai_secret", { p_secret: SECRET, p_user_id: prompt.userId, p_provider: provider });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(out.parsed).toEqual(parseImportedResult(SAMPLE));
      expect(out.parsed.ok).toBe(true);
      expect(out.model).toBe("served-model");
      expect(JSON.stringify(out)).not.toContain(KEYS[provider]);
    });
  }

  it("uses the provider's default model when none is given", async () => {
    const fetcher = fakeFetch(200, success("openai", SAMPLE));
    await runByokCompletion({ ...prompt, provider: "openai" }, { anon: fakeAnon(KEYS.openai).client, cronSecret: SECRET, fetcher });
    expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string).model).toBe("gpt-6-luna");
  });

  it("a malformed reply comes back as the handoff parser's own error", async () => {
    const fetcher = fakeFetch(200, success("gemini", "not json at all"));
    const out = await runByokCompletion({ ...prompt, provider: "gemini" }, { anon: fakeAnon(KEYS.gemini).client, cronSecret: SECRET, fetcher });
    expect(out.parsed).toEqual(parseImportedResult("not json at all"));
    expect(out.parsed.ok).toBe(false);
  });

  it("no stored key, no secret, or a refused secret is a configuration error and nothing is sent", async () => {
    const fetcher = fakeFetch(200, {});
    await expect(runByokCompletion({ ...prompt, provider: "anthropic" }, { anon: fakeAnon(null).client, cronSecret: SECRET, fetcher }))
      .rejects.toBeInstanceOf(ByokConfigurationError);
    await expect(runByokCompletion({ ...prompt, provider: "anthropic" }, { anon: fakeAnon(KEYS.anthropic).client, cronSecret: "", fetcher }))
      .rejects.toBeInstanceOf(ByokConfigurationError);
    await expect(runByokCompletion({ ...prompt, provider: "anthropic" }, { anon: fakeAnon(null, { message: "not allowed" }).client, cronSecret: SECRET, fetcher }))
      .rejects.toBeInstanceOf(ByokConfigurationError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("a model not offered for the provider is refused before the key is read", async () => {
    const anon = fakeAnon(KEYS.openai);
    await expect(runByokCompletion({ ...prompt, provider: "openai", model: "gpt-4o-mini" }, { anon: anon.client, cronSecret: SECRET, fetcher: fakeFetch(200, {}) }))
      .rejects.toBeInstanceOf(ByokConfigurationError);
    expect(anon.rpc).not.toHaveBeenCalled();
  });

  it("refusals are reported as refusals", async () => {
    const fetcher = fakeFetch(200, { model: "m", stop_reason: "refusal", content: [] });
    await expect(runByokCompletion({ ...prompt, provider: "anthropic" }, { anon: fakeAnon(KEYS.anthropic).client, cronSecret: SECRET, fetcher }))
      .rejects.toMatchObject({ kind: "refused" });
  });
});

describe("errors never carry the key", () => {
  const echoes = (provider: Provider, status: number) => ({
    error: { message: `Incorrect API key provided: ${KEYS[provider]}. Masked: ${KEYS[provider].slice(0, 12)}****${KEYS[provider].slice(-4)}`, code: status },
  });

  for (const provider of PROVIDERS) {
    for (const status of [401, 403, 429]) {
      it(`${provider} HTTP ${status}`, async () => {
        const fetcher = fakeFetch(status, echoes(provider, status));
        const err = await runByokCompletion({ ...prompt, provider }, { anon: fakeAnon(KEYS[provider]).client, cronSecret: SECRET, fetcher })
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ByokProviderError);
        const e = err as ByokProviderError;
        expect(e.kind).toBe(status === 429 ? "quota" : "auth");
        expect(e.status).toBe(status);
        const everything = `${e.message} ${e.detail} ${e.stack ?? ""} ${JSON.stringify(e)}`;
        expect(everything).not.toContain(KEYS[provider]);
        expect(everything).not.toContain(KEYS[provider].slice(0, 12));
        expect(everything).not.toContain(KEYS[provider].slice(4, 20));
      });
    }
  }

  it("a Gemini 400 API_KEY_INVALID counts as a rejected key", async () => {
    const fetcher = fakeFetch(400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } });
    await expect(runByokCompletion({ ...prompt, provider: "gemini" }, { anon: fakeAnon(KEYS.gemini).client, cronSecret: SECRET, fetcher }))
      .rejects.toMatchObject({ kind: "auth" });
  });

  it("scrub and redact remove provider keys even when partly masked", () => {
    for (const k of Object.values(KEYS)) {
      expect(scrub(`key=${k} end`, k)).not.toContain(k);
      expect(redact(`key ${k}`)).not.toContain(k.slice(4));
    }
    expect(redact("Incorrect API key provided: sk-proj-****WXYZ")).not.toContain("sk-proj");
  });
});

describe("verifyProviderApiKey", () => {
  it("sends a tiny request with the chosen model and reports the model that answered", async () => {
    const fetcher = fakeFetch(200, success("anthropic", "OK", "claude-haiku-5-5"));
    const out = await verifyProviderApiKey({ provider: "anthropic", apiKey: KEYS.anthropic, model: "claude-haiku-5-5" }, { fetcher });
    expect(out).toEqual({ ok: true, resolvedModel: "claude-haiku-5-5" });
    const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
    expect(body.max_tokens).toBe(16);
    expect(body.output_config).toEqual({ effort: "low" });
  });

  it("an empty answer (token limit reached) still proves the key works", async () => {
    const out = await verifyProviderApiKey({ provider: "gemini", apiKey: KEYS.gemini }, { fetcher: fakeFetch(200, { candidates: [{ content: { parts: [] }, finishReason: "MAX_TOKENS" }] }) });
    expect(out).toEqual({ ok: true, resolvedModel: "gemini-3.5-flash-lite" });
  });

  it("gives friendly messages without the key", async () => {
    const bad = await verifyProviderApiKey({ provider: "openai", apiKey: KEYS.openai }, { fetcher: fakeFetch(401, { error: { message: `bad key ${KEYS.openai}` } }) });
    expect(bad).toEqual({ ok: false, error: expect.stringMatching(/rejected this key/) });
    expect(JSON.stringify(bad)).not.toContain(KEYS.openai);
    const quota = await verifyProviderApiKey({ provider: "openrouter", apiKey: KEYS.openrouter }, { fetcher: fakeFetch(402, { error: { message: "Insufficient credits" } }) });
    expect(quota).toEqual({ ok: false, error: expect.stringMatching(/quota/) });
    const model = await verifyProviderApiKey({ provider: "openrouter", apiKey: KEYS.openrouter, model: "nope/not-a-model" }, { fetcher: fakeFetch(400, { error: { message: "nope/not-a-model is not a valid model ID" } }) });
    expect(model).toEqual({ ok: false, error: expect.stringMatching(/does not offer this model/) });
  });

  it("times out after the limit", async () => {
    const slow = vi.fn((_u: string | URL | Request, init?: RequestInit) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" })));
    }));
    const out = await verifyProviderApiKey({ provider: "openai", apiKey: KEYS.openai }, { fetcher: slow as unknown as typeof fetch, timeoutMs: 20 });
    expect(out).toEqual({ ok: false, error: expect.stringMatching(/did not answer in time/) });
  });

  it("refuses keys that cannot be real and models not offered, without calling the provider", async () => {
    const fetcher = fakeFetch(200, {});
    expect((await verifyProviderApiKey({ provider: "openai", apiKey: "short" }, { fetcher })).ok).toBe(false);
    expect((await verifyProviderApiKey({ provider: "openai", apiKey: "has spaces in it ok" }, { fetcher })).ok).toBe(false);
    expect((await verifyProviderApiKey({ provider: "anthropic", apiKey: KEYS.anthropic, model: "claude-3-5-haiku-latest" }, { fetcher })).ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("provider catalogue", () => {
  it("every default model is offered, retired models are not, and hints show four characters", () => {
    for (const p of PROVIDERS) expect(modelAllowed(p, PROVIDER_INFO[p].defaultModel)).toBe(true);
    expect(modelAllowed("gemini", "gemini-2.5-flash")).toBe(false);
    expect(modelAllowed("openai", "gpt-4o-mini")).toBe(false);
    expect(modelAllowed("openrouter", "anthropic/claude-haiku-5.5")).toBe(true);
    expect(modelAllowed("openrouter", "bad model id")).toBe(false);
    expect(keyHint(KEYS.openai)).toBe("...WXYZ");
  });
});
