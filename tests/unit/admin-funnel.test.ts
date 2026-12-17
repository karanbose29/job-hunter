import { describe, expect, it } from "vitest";
import { pct, readFunnel } from "@/lib/admin-funnel";

describe("readFunnel", () => {
  it("puts the steps in order with each one's share of the step before and of everyone", () => {
    const f = readFunnel({ signed_up: 40, cv_in: 30, approved: 15, prepared: 6, applied: 3, active_7d: 12, applications: 25, applications_applied: 4 });
    expect(f.steps.map((s) => [s.key, s.n, s.ofPrev, s.ofAll])).toEqual([
      ["signed_up", 40, null, null], ["cv_in", 30, 0.75, 0.75], ["approved", 15, 0.5, 0.375], ["prepared", 6, 0.4, 0.15], ["applied", 3, 0.5, 0.075],
    ]);
    expect([f.active7d, f.applications, f.applicationsApplied]).toEqual([12, 25, 4]);
  });

  it("never shows NaN: bad or missing values are 0, and a share of 0 people is empty", () => {
    const f = readFunnel({ signed_up: "abc", cv_in: -2, approved: null, applications: "7" });
    expect(f.steps.map((s) => s.n)).toEqual([0, 0, 0, 0, 0]);
    expect(f.steps[1].ofPrev).toBeNull();
    expect(f.applications).toBe(7);
    expect(readFunnel(null).steps).toHaveLength(5);
  });
});

describe("pct", () => {
  it("rounds, says 'under 1%' for tiny shares, and a dash for none", () => {
    expect([pct(0.375), pct(0.004), pct(0), pct(1), pct(null)]).toEqual(["38%", "under 1%", "0%", "100%", "—"]);
  });
});
