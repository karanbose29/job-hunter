/** /admin's AI use: token counts from each provider, recording each call, and the summary's words. Synthetic data only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readUsage, runHostedCompletion } from "@/lib/ai/byok-router";
import { budgetLeft, costOf, parsePrice, readUsageSummary, tokens, units, usd } from "@/lib/admin-usage";
import { describeLog, type LogRow } from "@/lib/admin-log";
import { countedRun, type HostedClaim, type HuntDeps } from "@/lib/services/hunt";
import type { Ctx } from "@/lib/services/types";

const REPLY = JSON.stringify({ cv_bullets: [], cover_note: "", answers: [] });
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("tokens each provider reports", () => {
  it("counts Gemini's thinking as output", () => {
    expect(readUsage("gemini", { usageMetadata: { promptTokenCount: 6000, candidatesTokenCount: 900, thoughtsTokenCount: 2100 } })).toEqual({ input: 6000, output: 3000 });
  });
  it("reads OpenAI, OpenRouter and Anthropic", () => {
    expect(readUsage("openai", { usage: { prompt_tokens: 10, completion_tokens: 5 } })).toEqual({ input: 10, output: 5 });
    expect(readUsage("openrouter", { usage: { prompt_tokens: 7, completion_tokens: 3 } })).toEqual({ input: 7, output: 3 });
    expect(readUsage("anthropic", { usage: { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 40 } })).toEqual({ input: 120, output: 40 });
  });
  it("says null when the provider does not report, and never NaN", () => {
    expect(readUsage("gemini", {})).toBeNull();
    expect(readUsage("openai", { usage: { prompt_tokens: "x", completion_tokens: -3 } })).toEqual({ input: 0, output: 0 });
  });
});

describe("recording calls on Job Hunter's AI", () => {
  const engine = { provider: "gemini" as const, model: "gemini-3.5-flash-lite" };
  const setup = () => { vi.stubEnv("HOSTED_AI_ENABLED", "1"); vi.stubEnv("HOSTED_GEMINI_API_KEY", "synthetic-gemini-key-123456"); };

  it("records the action, the model asked for and the tokens of a call that worked", async () => {
    setup();
    const record = vi.fn(async () => {});
    const fetcher = vi.fn<typeof fetch>(async () => ok({ modelVersion: "gemini-3.5-flash-lite-001", usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 200 },
      candidates: [{ content: { parts: [{ text: REPLY }] } }] }));
    const reply = await runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine, meter: { kind: "prepare", units: 1 } }, { fetcher, record });
    expect(reply.usage).toEqual({ input: 500, output: 200 });
    expect(record).toHaveBeenCalledWith({ kind: "prepare", units: 1, provider: "gemini", model: "gemini-3.5-flash-lite", ok: true, input: 500, output: 200 });
  });
  it("records a failed call too, with the tokens a refused reply still used", async () => {
    setup();
    const record = vi.fn(async () => {});
    const fetcher = vi.fn<typeof fetch>(async () => ok({ usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 0 }, candidates: [{ finishReason: "SAFETY" }] }));
    await expect(runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine, meter: { kind: "adapt", units: 0.25 } }, { fetcher, record })).rejects.toThrow();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: "adapt", ok: false, input: 300, output: 0 }));
  });
  it("records nothing when there is no meter, or when no call was made", async () => {
    setup();
    const record = vi.fn(async () => {});
    const fetcher = vi.fn<typeof fetch>(async () => ok({ candidates: [{ content: { parts: [{ text: REPLY }] } }] }));
    await runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine }, { fetcher, record });
    vi.stubEnv("HOSTED_AI_ENABLED", "0");
    await expect(runHostedCompletion({ systemPrompt: "S", userPrompt: "U", engine, meter: { kind: "test", units: 0 } }, { fetcher, record })).rejects.toThrow(/not set up/);
    expect(record).not.toHaveBeenCalled();
  });
  it("names the action from the run: a whole run is Prepare, a quarter is Adapt, unless told", async () => {
    const completeHosted = vi.fn(async () => ({ provider: "gemini", model: "m", raw: REPLY, parsed: { ok: false } }));
    const claimHosted = vi.fn(async (): Promise<HostedClaim> => ({ ok: true, runs: 1, cap: 5, period_start: "2026-12-01T00:00:00Z" }));
    const ctx = { supabase: {} as never, userId: "11111111-1111-4111-8111-111111111111" } as Ctx;
    const d = { claimHosted, completeHosted } as unknown as HuntDeps;
    const go = (cost: number, kind?: "cv_improve") => countedRun(ctx, { kind: "hosted", ...engine }, cost, d, (c) => c({ systemPrompt: "S", userPrompt: "U" }), kind);
    await go(1);
    await go(0.25);
    await go(0.25, "cv_improve");
    expect(completeHosted.mock.calls.map((c) => (c as unknown as [{ meter: unknown }])[0].meter)).toEqual([
      { kind: "prepare", units: 1 }, { kind: "adapt", units: 0.25 }, { kind: "cv_improve", units: 0.25 },
    ]);
  });
});

describe("the AI use summary", () => {
  const raw = {
    windows: [
      { key: "today", counted: 1, calls: 2, failed: 1, units: "1.00", input: 7000, output: 3500, cost: "0.0018", unpriced: 1, by_kind: { prepare: { calls: 1, units: 1 }, test: { calls: 1, units: 0 }, nonsense: { calls: 9 } } },
      { key: "total", counted: 40, calls: 4, failed: 1, units: 1.25, input: 13000, output: 6500, cost: 0.0036, unpriced: 1, by_kind: {} },
    ],
    budget: { amount: "20.00", since: "2026-12-07", spent: 0.0026, unpriced: 1 },
    prices: { "gemini gemini-3.5-flash-lite": { in: "0.10", out: 0.4 } },
    models: ["gemini gemini-3.5-flash-lite", 7],
    recorded_since: "2026-12-17T04:00:00Z",
  };
  it("keeps all four windows in order, with numbers and known actions only", () => {
    const u = readUsageSummary(raw);
    expect(u.windows.map((w) => w.key)).toEqual(["today", "week", "month", "total"]);
    expect(u.windows[0]).toMatchObject({ calls: 2, units: 1, cost: 0.0018, byKind: { prepare: { calls: 1, units: 1 }, test: { calls: 1, units: 0 } } });
    expect(u.windows[0].byKind).not.toHaveProperty("nonsense");
    expect(u.windows[1]).toMatchObject({ calls: 0, cost: 0, input: 0 });
    expect(u.budget).toEqual({ amount: 20, since: "2026-12-07", spent: 0.0026, unpriced: 1 });
    expect(u.prices["gemini gemini-3.5-flash-lite"]).toEqual({ in: 0.1, out: 0.4 });
    expect(u.models).toEqual(["gemini gemini-3.5-flash-lite"]);
  });
  it("survives a missing or broken summary without NaN", () => {
    const u = readUsageSummary(null);
    expect(u.windows).toHaveLength(4);
    expect(JSON.stringify(u)).not.toContain("NaN");
  });
  it("estimates cost per million tokens, the same sum as the database", () => {
    expect(costOf({ in: 0.1, out: 0.4 }, 6000, 3000)).toBeCloseTo(0.0018, 10);
    expect(costOf({ in: 2, out: 10 }, 1_000_000, 100_000)).toBeCloseTo(3, 10);
  });
  it("shows money, tokens and runs plainly", () => {
    expect(usd(0)).toBe("$0.00");
    expect(usd(0.0026)).toBe("under $0.01");
    expect(usd(19.997)).toBe("$20.00");
    expect(usd(1234.5)).toBe("$1,234.50");
    expect(tokens(950)).toBe("950");
    expect(tokens(6500)).toBe("6.5k");
    expect(tokens(13000)).toBe("13k");
    expect(tokens(1_250_000)).toBe("1.3M");
    expect(units(1.25)).toBe("1.25");
    expect(units(0.5)).toBe("0.5");
    expect(units(3)).toBe("3");
  });
  it("says what is left of the budget, and when it is over", () => {
    expect(budgetLeft({ amount: 20, since: "", spent: 5, unpriced: 0 })).toEqual({ left: 15, share: 0.25, over: false });
    expect(budgetLeft({ amount: 20, since: "", spent: 25, unpriced: 0 })).toEqual({ left: 0, share: 1, over: true });
    expect(budgetLeft({ amount: 0, since: "", spent: 0, unpriced: 0 }).share).toBe(0);
  });
  it("reads a typed price", () => {
    expect(parsePrice("0.10")).toBe(0.1);
    expect(parsePrice("$2")).toBe(2);
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("-1")).toBe("bad");
    expect(parsePrice("1e3")).toBe("bad");
    expect(parsePrice("5000")).toBe("bad");
  });
  it("logs price and budget changes in words", () => {
    const row = (action: string, detail: string): LogRow => ({ at: "", action, amount: null, admin_email: null, target_email: null, target_name: null, detail });
    expect(describeLog(row("ai_price", "gemini gemini-3.5-flash-lite 0.10 0.40"))).toBe("Set the price of Gemini 3.5 Flash-Lite to $0.10 in and $0.40 out per million tokens");
    expect(describeLog(row("ai_price", "gemini gemini-3.5-flash-lite"))).toBe("Cleared the price of Gemini 3.5 Flash-Lite");
    expect(describeLog(row("ai_budget", "20.00 2026-12-07"))).toBe("Set the AI budget to $20.00 from 2026-12-07");
  });
});
