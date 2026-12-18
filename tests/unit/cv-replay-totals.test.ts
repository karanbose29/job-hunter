/** CV replay totals: the arithmetic, the row kept (numbers only), and the nightly route's secret. */
import { describe, expect, it } from "vitest";
import { addToTotals, emptyTotals, replayRow } from "@/lib/services/cv-replay";
import { replayDelta } from "@/lib/admin-learning";
import { GET } from "@/app/api/cron/cv-replay/route";
import type { CvMetrics } from "@/lib/services/learning";

const m = (over: Partial<CvMetrics>): CvMetrics => ({
  file_ext: "pdf", name_correct: true, headline_correct: true, dates_correct: true,
  skills_drafted: 10, skills_kept: 8, skills_removed: 2, skills_added: 2, roles_manual: 0, ...over,
});

describe("CV replay totals", () => {
  it("count each part only where the candidate had something to compare", () => {
    const t = emptyTotals();
    addToTotals(t, m({}));
    addToTotals(t, m({ file_ext: "docx", name_correct: false, headline_correct: null, dates_correct: false, skills_drafted: 0, skills_kept: 0, skills_added: 5 }));
    const row = replayRow(t, { source: "nightly_cron", parserVersion: "abc1234", activeRules: 3 });
    expect(row).toMatchObject({
      run_source: "nightly_cron", parser_version: "abc1234", active_rules_count: 3, profiles_evaluated: 2,
      name_accuracy_pct: 50, headline_accuracy_pct: 100, dates_accuracy_pct: 50,
      skills_kept_pct: 80, skills_found_pct: 53.33,
    });
    expect(row.overall_accuracy_pct).toBeCloseTo((50 + 100 + 50 + 80 + 53.33) / 5, 1);
    expect(row.by_file_ext).toEqual({ docx: { n: 1, overall: 0 }, pdf: { n: 1, overall: 92 } });
  });

  it("keep numbers and file types only", () => {
    const t = emptyTotals();
    addToTotals(t, m({}));
    const row = replayRow(t, { source: "manual_admin", parserVersion: "local", activeRules: 0 });
    const text = JSON.stringify(row);
    expect(text).not.toMatch(/@|\bname\b"|skills"|text/);
    for (const [k, v] of Object.entries(row)) if (!["run_source", "parser_version", "by_file_ext"].includes(k)) expect(v === null || typeof v === "number", k).toBe(true);
  });

  it("show nothing, not zero, when there is nothing to compare", () => {
    const row = replayRow(emptyTotals(), { source: "nightly_cron", parserVersion: "x", activeRules: 0 });
    expect(row.profiles_evaluated).toBe(0);
    expect(row.overall_accuracy_pct).toBeNull();
    expect(row.by_file_ext).toEqual({});
  });

  it("describe the change between runs", () => {
    expect(replayDelta(89.4, 87.3)).toBe("+2.1 points");
    expect(replayDelta(80, 80.4)).toBe("−0.4 points");
    expect(replayDelta(80, 80)).toBe("no change");
    expect(replayDelta(80, null)).toBeNull();
  });

  it("refuse the nightly route without the cron secret", async () => {
    const before = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "a".repeat(40);
    try {
      expect((await GET(new Request("http://localhost/api/cron/cv-replay"))).status).toBe(401);
      expect((await GET(new Request("http://localhost/api/cron/cv-replay", { headers: { authorization: `Bearer ${"b".repeat(40)}` } }))).status).toBe(401);
    } finally {
      process.env.CRON_SECRET = before;
    }
  });
});
