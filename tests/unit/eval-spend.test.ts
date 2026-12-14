import { describe, expect, it } from "vitest";
import { costOf, MAX_USD, Meter, worstCall } from "../../evals/spend";

describe("the eval spending stop", () => {
  it("counts thinking as output, and an uncounted reply at its worst", () => {
    expect(costOf({ promptTokenCount: 1_000_000, candidatesTokenCount: 500_000, thoughtsTokenCount: 500_000 })).toBeCloseTo(2.8);
    const m = new Meter(0.5, 12_000);
    m.add(undefined);
    expect(m.spent).toBeCloseTo(worstCall(12_000));
  });
  it("stops before the next call could pass the limit, and takes no higher limit", () => {
    const m = new Meter(0.1, 12_000);
    let calls = 0;
    while (m.canCall()) { m.add(undefined); calls++; }
    expect(calls).toBe(3);
    expect(m.spent).toBeLessThanOrEqual(0.1);
    for (const bad of [0, -1, NaN, MAX_USD + 0.01]) expect(() => new Meter(bad, 12_000)).toThrow();
  });
});
