/** Job Hunter's AI on a provider chosen on /admin: wording, choices, routing and consent. Synthetic data only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { runHostedCompletion } from "@/lib/ai/byok-router";
import { hostedCopy, openRouterMaker, HOSTED_DEFAULT } from "@/lib/ai/hosted-copy";
import { readEngine } from "@/lib/ai/hosted";
import { engineOptions, parseEngineChoice } from "@/lib/admin-engine";
import { describeLog } from "@/lib/admin-log";
import { engineTestMessage } from "@/lib/services/hosted-test";
import { agreedTo, countedRun, type HostedClaim, type HuntDeps } from "@/lib/services/hunt";
import type { Ctx } from "@/lib/services/types";

const REPLY = JSON.stringify({ cv_bullets: [], cover_note: "", answers: [] });
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("the words for Job Hunter's AI", () => {
  it("name the company that receives the data, for each provider", () => {
    expect(hostedCopy(HOSTED_DEFAULT)).toMatchObject({ name: "Google's Gemini", to: "Google" });
    expect(hostedCopy({ provider: "anthropic", model: "claude-haiku-5-5" })).toMatchObject({ name: "Anthropic's Claude", to: "Anthropic" });
    expect(hostedCopy({ provider: "openai", model: "gpt-6-luna" })).toMatchObject({ name: "OpenAI's GPT", to: "OpenAI" });
    const or = hostedCopy({ provider: "openrouter", model: "mistralai/mistral-large" });
    expect(or.to).toBe("OpenRouter, which passes it to Mistral AI");
    expect(or.terms).toContain("only companies that do not train");
    for (const p of ["gemini", "openai", "anthropic", "openrouter"] as const) {
      const c = hostedCopy({ provider: p, model: "google/x" });
      expect(c.terms).not.toMatch(/—/);
      expect(c.where).toMatch(/outside India/);
    }
  });
  it("name an OpenRouter model's maker from its id", () => {
    expect(openRouterMaker("google/gemini-3.5-flash-lite")).toBe("Google");
    expect(openRouterMaker("meta-llama/llama-5")).toBe("Meta");
    expect(openRouterMaker("newco/model")).toBe("newco");
  });
});

describe("choosing the AI on /admin", () => {
  it("lists every offered model, marking providers without a key", () => {
    const opts = engineOptions({ gemini: true, openai: false, anthropic: true, openrouter: false });
    expect(opts.find((o) => o.value === "anthropic claude-haiku-5-5")).toMatchObject({ keySet: true, label: "Anthropic Claude Haiku 5.5" });
    expect(opts.find((o) => o.provider === "openai")?.label).toMatch(/\(no key\)$/);
  });
  it("takes only models offered for the provider, and any OpenRouter id typed in", () => {
    expect(parseEngineChoice("anthropic claude-haiku-5-5")).toEqual({ provider: "anthropic", model: "claude-haiku-5-5" });
    expect(parseEngineChoice("anthropic gpt-6-luna")).toBeNull();
    expect(parseEngineChoice("someone model")).toBeNull();
    expect(parseEngineChoice("openrouter google/gemini-3.5-flash-lite", " qwen/qwen-4 ")).toEqual({ provider: "openrouter", model: "qwen/qwen-4" });
    expect(parseEngineChoice("gemini gemini-3.5-flash-lite", "qwen/qwen-4")).toEqual({ provider: "gemini", model: "gemini-3.5-flash-lite" });
    expect(parseEngineChoice("openrouter google/gemini-3.5-flash-lite", "bad id!")).toBeNull();
  });
  it("reads the stored setting, refusing anything unknown", () => {
    expect(readEngine({ provider: "openai", model: "gpt-6-luna" })).toEqual({ provider: "openai", model: "gpt-6-luna" });
    expect(readEngine({ provider: "openai", model: "retired-model" })).toBeNull();
    expect(readEngine(null)).toBeNull();
  });
  it("logs a switch in plain words", () => {
    expect(describeLog({ at: "2026-12-17T00:00:00Z", action: "engine", amount: null, admin_email: "a@x.test", target_email: null, target_name: null, detail: "anthropic claude-haiku-5-5" }))
      .toBe("Switched Job Hunter's AI to Anthropic Claude Haiku 5.5");
  });
  it("says whether a test passed", () => {
    expect(engineTestMessage("X", { ok: true, seconds: 4.2, lines: 9, problems: [] })).toEqual({ ok: true, text: "Test on X passed in 4.2 s: 9 lines, no unflagged problems." });
    const bad = engineTestMessage("X", { ok: true, seconds: 3, lines: 9, problems: [{ where: "cv", kind: "tense", what: "led", text: "t", warned: false }] });
    expect(bad.ok).toBe(false);
    expect(bad.text).toMatch(/1 unflagged problem.*tense \(led\)/);
    expect(engineTestMessage("X", { ok: false, seconds: 1, error: "nope" }).ok).toBe(false);
  });
});

describe("calling the chosen provider", () => {
  it("uses that provider's own key and URL, without Gemini's thinking setting", async () => {
    vi.stubEnv("HOSTED_AI_ENABLED", "1");
    vi.stubEnv("HOSTED_ANTHROPIC_API_KEY", "synthetic-anthropic-key-123456");
    const fetcher = vi.fn<typeof fetch>(async () => ok({ model: "claude-haiku-5-5", content: [{ type: "text", text: REPLY }] }));
    await runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine: { provider: "anthropic", model: "claude-haiku-5-5" } }, { fetcher });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init!.headers as Record<string, string>)["x-api-key"]).toBe("synthetic-anthropic-key-123456");
    expect(String(init!.body)).not.toContain("thinking");
    expect(JSON.parse(String(init!.body)).model).toBe("claude-haiku-5-5");
  });
  it("asks Claude for medium effort on applications, and low for rewording lines", async () => {
    vi.stubEnv("HOSTED_AI_ENABLED", "1");
    vi.stubEnv("HOSTED_ANTHROPIC_API_KEY", "synthetic-anthropic-key-123456");
    const fetcher = vi.fn<typeof fetch>(async () => ok({ model: "claude-haiku-5-5", content: [{ type: "text", text: REPLY }] }));
    const engine = { provider: "anthropic", model: "claude-haiku-5-5" } as const;
    await runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine }, { fetcher });
    await runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine, noThinking: true }, { fetcher });
    await runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine, effort: "low" }, { fetcher });
    const efforts = fetcher.mock.calls.map(([, init]) => JSON.parse(String(init!.body)).output_config.effort);
    expect(efforts).toEqual(["medium", "low", "low"]);
  });
  it("sends no Claude effort to Gemini", async () => {
    vi.stubEnv("HOSTED_AI_ENABLED", "1");
    vi.stubEnv("HOSTED_GEMINI_API_KEY", "synthetic-gemini-key-123456");
    const fetcher = vi.fn<typeof fetch>(async () => ok({ candidates: [{ content: { parts: [{ text: REPLY }] } }] }));
    await runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine: HOSTED_DEFAULT, effort: "high" }, { fetcher });
    expect(String(fetcher.mock.calls[0][1]!.body)).not.toContain("effort");
  });
  it("refuses a provider whose key is not set, even when another key is", async () => {
    vi.stubEnv("HOSTED_AI_ENABLED", "1");
    vi.stubEnv("HOSTED_GEMINI_API_KEY", "synthetic-gemini-key-123456");
    const fetcher = vi.fn<typeof fetch>();
    await expect(runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine: { provider: "openai", model: "gpt-6-luna" } }, { fetcher })).rejects.toThrow(/not set up/);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("drafts on the provider the claim checked consent for", async () => {
    const completeHosted = vi.fn(async () => ({ provider: "anthropic", model: "claude-haiku-5-5", raw: REPLY, parsed: { ok: false } }));
    const claimHosted = vi.fn(async (): Promise<HostedClaim> => ({ ok: true, runs: 1, cap: 5, period_start: "2026-12-01T00:00:00Z", provider: "anthropic", model: "claude-haiku-5-5" }));
    const ctx = { supabase: {} as never, userId: "11111111-1111-4111-8111-111111111111" } as Ctx;
    await countedRun(ctx, { kind: "hosted", provider: "gemini", model: "gemini-3.5-flash-lite" }, 1, { claimHosted, completeHosted } as unknown as HuntDeps,
      (complete) => complete({ systemPrompt: "S", userPrompt: "U" }));
    expect(completeHosted).toHaveBeenCalledWith(expect.objectContaining({ engine: { provider: "anthropic", model: "claude-haiku-5-5" } }));
  });
});

describe("consent", () => {
  it("counts only for a company the candidate agreed to", () => {
    expect(agreedTo({ hosted_ai_agreed_at: "2026-12-10T00:00:00Z", hosted_ai_agreed_providers: ["gemini"] }, "gemini")).toBe(true);
    expect(agreedTo({ hosted_ai_agreed_at: "2026-12-10T00:00:00Z", hosted_ai_agreed_providers: ["gemini"] }, "anthropic")).toBe(false);
    expect(agreedTo({ hosted_ai_agreed_at: null, hosted_ai_agreed_providers: ["gemini"] }, "gemini")).toBe(false);
    expect(agreedTo(null, "gemini")).toBe(false);
  });
});
