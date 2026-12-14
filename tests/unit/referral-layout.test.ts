import { describe, expect, it } from "vitest";
import { labelsThatFit, layoutGraph, relax, type LayoutNode } from "@/lib/referral-layout";

const nodes: LayoutNode[] = [{ kind: "you", r: 24 },
  ...Array.from({ length: 12 }, (_, i): LayoutNode => ({ kind: "company", r: 16, known: i < 8 })),
  ...Array.from({ length: 60 }, (_, i): LayoutNode => ({ kind: "contact", r: 8, company: 1 + (i % 8) }))];

describe("referral graph layout", () => {
  it("keeps you in the middle, parts every dot, and comes out the same each time", () => {
    const p = layoutGraph(nodes, 1.4);
    expect(p[0]).toEqual({ x: 0, y: 0 });
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) expect(Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y)).toBeGreaterThan(10);
    expect(layoutGraph(nodes, 1.4)).toEqual(p);
    expect(layoutGraph([nodes[0]])).toEqual([{ x: 0, y: 0 }]);
  });

  it("leaves a dragged dot where it was put", () => {
    const from = layoutGraph(nodes).map((q, i) => (i === 3 ? { x: 5, y: 5 } : q));
    expect(relax(nodes, from, { ticks: 5, heat: 0.5, aspect: 1, pinned: new Set([3]) })[3]).toEqual({ x: 5, y: 5 });
  });

  it("hides names that would cover another name or a dot, except the chosen one", () => {
    const l = (id: number, x: number, o = {}) => ({ id, x, y: 0, width: 40, ...o });
    expect([...labelsThatFit([l(1, 0), l(2, 10), l(3, 100)])]).toEqual([1, 3]);
    expect([...labelsThatFit([l(1, 0), l(2, 10, { always: true })])]).toEqual([2]);
    expect([...labelsThatFit([l(1, 0), l(2, 100, { overDots: true })], [{ x: 0, y: -4, r: 8 }, { x: 100, y: -4, r: 8 }])]).toEqual([2]);
  });
});
