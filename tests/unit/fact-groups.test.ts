import { describe, expect, it } from "vitest";
import { factBlocks } from "@/lib/fact-groups";
import { fitScore } from "@/lib/fit/assess";

const facts = [
  { id: "F1", kind: "summary" as const, text: "Product leader in payments." },
  { id: "F2", kind: "experience" as const, text: "Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present" },
  { id: "F3", kind: "achievement" as const, text: "Launched UPI autopay for 2 million users." },
  { id: "F4", kind: "experience" as const, text: "Analyst, Orbit Bank, Pune, Jun 2017 - Dec 2020" },
  { id: "F5", kind: "achievement" as const, text: "Built the weekly risk report." },
  { id: "F6", kind: "education" as const, text: "MBA, Example Institute, 2017" },
  { id: "F7", kind: "skill" as const, text: "SQL" },
];

describe("facts to share, laid out like the profile", () => {
  const blocks = factBlocks(facts);

  it("groups experience under its roles, with no fact numbers in the text", () => {
    expect(blocks.map((b) => b.title)).toEqual(["Summary", "Experience", "Education and certifications", "Skills"]);
    const exp = blocks[1].rows;
    expect(exp).toHaveLength(2);
    expect(exp[0].heading).toEqual({ text: "Product Manager · Lumen Payments, Bengaluru · Jan 2021 to now", ids: ["F2"] });
    expect(exp[0].items).toEqual([{ id: "F3", text: "Launched UPI autopay for 2 million users." }]);
    expect(exp[1].heading?.ids).toEqual(["F4"]);
  });

  it("keeps every fact exactly once", () => {
    const ids = blocks.flatMap((b) => b.rows.flatMap((r) => [...(r.heading?.ids ?? []), ...r.items.map((i) => i.id)]));
    expect(ids.sort()).toEqual(facts.map((f) => f.id).sort());
  });
});

describe("fit score", () => {
  const s = (n: number) => Array.from({ length: n }, () => ({ requirement: "x", evidence: [] }));
  const g = (n: number) => Array.from({ length: n }, () => ({ requirement: "x", note: "" }));

  it("is the share of checked requirements your facts show", () => {
    expect(fitScore({ strengths: s(5), gaps: g(14) })).toEqual({ percent: 26, label: "Low match", matched: 5, checked: 19 });
    expect(fitScore({ strengths: s(1), gaps: g(1) })?.label).toBe("Partial match");
    expect(fitScore({ strengths: s(7), gaps: g(3) })?.label).toBe("Strong match");
  });

  it("is empty when nothing could be checked", () => {
    expect(fitScore({ strengths: [], gaps: [] })).toBeNull();
  });
});
