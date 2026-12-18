import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { costOf, MAX_USD, Meter, tokensOf, worstCall } from "../../evals/spend";

describe("the eval spending stop", () => {
  it("counts thinking as output, and an uncounted reply at its worst", () => {
    const gemini = tokensOf({ usageMetadata: { promptTokenCount: 1_000_000, candidatesTokenCount: 500_000, thoughtsTokenCount: 500_000 } });
    expect(costOf("gemini-3.5-flash-lite", gemini!)).toBeCloseTo(2.8);
    const claude = tokensOf({ usage: { input_tokens: 1_000_000, output_tokens: 1_000_000 } });
    expect(costOf("claude-haiku-5-5", claude!)).toBeCloseTo(0.6);
    expect(tokensOf({})).toBeNull();
    const m = new Meter("gemini-3.5-flash-lite", 0.5, 12_000, { ledger: null });
    m.add(null);
    expect(m.spent).toBeCloseTo(worstCall("gemini-3.5-flash-lite", 12_000));
  });
  it("stops before the next call could pass the limit, and takes no higher limit", () => {
    const m = new Meter("gemini-3.5-flash-lite", 0.1, 12_000, { ledger: null });
    let calls = 0;
    while (m.canCall()) { m.add(null); calls++; }
    expect(calls).toBe(3);
    expect(m.spent).toBeLessThanOrEqual(0.1);
    for (const bad of [0, -1, NaN, MAX_USD + 0.01]) expect(() => new Meter("gemini-3.5-flash-lite", bad, 12_000, { ledger: null })).toThrow();
  });
  it("stops all runs together at the total, kept between runs", () => {
    const ledger = path.join(mkdtempSync(path.join(tmpdir(), "eval-spend-")), "spent.json");
    writeFileSync(ledger, JSON.stringify({ usd: 0.95 }));
    const m = new Meter("claude-sonnet-5-5", 0.5, 12_000, { ledger, total: 1 });
    expect(m.canCall()).toBe(false);
    const cheap = new Meter("claude-haiku-5-5", 0.5, 12_000, { ledger, total: 1 });
    expect(cheap.canCall()).toBe(true);
    cheap.add({ input: 2000, output: 4000, thinking: 0 });
    expect(JSON.parse(readFileSync(ledger, "utf8")).usd).toBeCloseTo(0.95 + 0.0022);
  });
});
