import { describe, expect, it } from "vitest";
import { columnOf, isQuiet } from "@/lib/services/applications";

const now = new Date("2026-12-12T10:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 864e5).toISOString();

describe("Track board columns", () => {
  it("puts an Applied card in Follow up 7 days after applying or the last follow-up", () => {
    expect(columnOf({ stage: "applied", follow_up_from: daysAgo(6) }, now)).toBe("applied");
    expect(columnOf({ stage: "applied", follow_up_from: daysAgo(7) }, now)).toBe("followup");
    expect(columnOf({ stage: "applied", follow_up_from: daysAgo(20) }, now)).toBe("followup");
  });

  it("never puts other stages in Follow up", () => {
    for (const stage of ["saved", "preparing", "interviewing", "offer", "on_hold", "closed"] as const) {
      expect(columnOf({ stage, follow_up_from: daysAgo(40) }, now)).toBe(stage);
    }
  });

  it("suggests Ghosted after 30 quiet days, only while waiting on the company", () => {
    expect(isQuiet({ stage: "applied", updated_at: daysAgo(29) }, now)).toBe(false);
    expect(isQuiet({ stage: "applied", updated_at: daysAgo(30) }, now)).toBe(true);
    expect(isQuiet({ stage: "interviewing", updated_at: daysAgo(45) }, now)).toBe(true);
    for (const stage of ["saved", "preparing", "offer", "on_hold", "closed"] as const) expect(isQuiet({ stage, updated_at: daysAgo(90) }, now)).toBe(false);
  });
});
