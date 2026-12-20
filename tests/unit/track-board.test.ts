import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { columnOf, followUpStatus, isQuiet } from "@/lib/services/applications";
import { OUTCOME_LABEL, OUTCOMES, STAGE_LABEL } from "@/lib/services/types";

const now = new Date("2026-12-12T10:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 864e5).toISOString();

describe("Track board columns", () => {
  it("puts an Applied card in Follow up from its follow-up date, in India's calendar", () => {
    // 10:00 UTC on 12 Dec is 15:30 in India.
    expect(columnOf({ stage: "applied", follow_up_due_on: "2026-12-13" }, now)).toBe("applied");
    expect(columnOf({ stage: "applied", follow_up_due_on: "2026-12-12" }, now)).toBe("followup");
    expect(columnOf({ stage: "applied", follow_up_due_on: "2026-11-30" }, now)).toBe("followup");
    // 20:00 UTC on 12 Dec is already 13 Dec in India.
    expect(columnOf({ stage: "applied", follow_up_due_on: "2026-12-13" }, new Date("2026-12-12T20:00:00Z"))).toBe("followup");
  });

  it("never puts other stages in Follow up", () => {
    for (const stage of ["saved", "preparing", "interviewing", "offer", "on_hold", "closed"] as const) {
      expect(columnOf({ stage, follow_up_due_on: "2026-01-01" }, now)).toBe(stage);
    }
  });

  it("says how each follow-up date turned out", () => {
    const today = "2026-12-12";
    const open = { ended_at: null, ended_how: null };
    expect(followUpStatus({ due_on: "2026-12-14", ...open }, today)).toBe("upcoming");
    expect(followUpStatus({ due_on: today, ...open }, today)).toBe("due");
    expect(followUpStatus({ due_on: "2026-12-10", ...open }, today)).toBe("missed");
    // Followed up, even late, counts as followed up.
    expect(followUpStatus({ due_on: "2026-12-05", ended_at: "2026-12-08T05:00:00Z", ended_how: "followed_up" }, today)).toBe("followed_up");
    // Changed before the day came, or after it passed (missed). The day is India's: 20:00 UTC on 9 Dec is 10 Dec there.
    expect(followUpStatus({ due_on: "2026-12-10", ended_at: "2026-12-09T05:00:00Z", ended_how: "changed" }, today)).toBe("changed");
    expect(followUpStatus({ due_on: "2026-12-09", ended_at: "2026-12-09T20:00:00Z", ended_how: "changed" }, today)).toBe("missed");
    expect(followUpStatus({ due_on: "2026-12-10", ended_at: "2026-12-10T05:00:00Z", ended_how: "changed" }, today)).toBe("changed");
    expect(followUpStatus({ due_on: "2026-12-20", ended_at: "2026-12-11T05:00:00Z", ended_how: "left_applied" }, today)).toBe("moved_on");
  });

  it("suggests Ghosted after 30 quiet days, only while waiting on the company", () => {
    expect(isQuiet({ stage: "applied", updated_at: daysAgo(29) }, now)).toBe(false);
    expect(isQuiet({ stage: "applied", updated_at: daysAgo(30) }, now)).toBe(true);
    expect(isQuiet({ stage: "interviewing", updated_at: daysAgo(45) }, now)).toBe(true);
    for (const stage of ["saved", "preparing", "offer", "on_hold", "closed"] as const) expect(isQuiet({ stage, updated_at: daysAgo(90) }, now)).toBe(false);
  });
});

describe("Close outcomes", () => {
  it("labels every outcome, and Ghosted permanently reads apart from the Ghosted column", () => {
    for (const o of OUTCOMES) expect(OUTCOME_LABEL[o]).toBeTruthy();
    expect(OUTCOME_LABEL.ghosted).toBe("Ghosted permanently");
    expect(OUTCOME_LABEL.ghosted).not.toBe(STAGE_LABEL.on_hold);
  });

  it("matches the outcomes the latest move_application accepts", () => {
    const dir = "supabase/migrations";
    const sql = readdirSync(dir).sort().map((f) => readFileSync(`${dir}/${f}`, "utf8")).filter((t) => /function public\.move_application\(/.test(t)).at(-1)!;
    const list = sql.match(/coalesce\(p_outcome, ''\) not in \(([^)]*)\)/)![1];
    expect(list.split(",").map((x) => x.trim().replace(/'/g, ""))).toEqual([...OUTCOMES]);
  });
});
