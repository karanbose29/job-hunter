/**
 * CI gate for the CV reader: it must do at least as well on the invented CVs in evals/cv-replay as
 * evals/cv-replay/baseline.json says. Free, no AI. `npm run eval:cv-replay` runs only this.
 */
import { describe, expect, it } from "vitest";
import baseline from "../../evals/cv-replay/baseline.json";
import { FIXTURES } from "../../evals/cv-replay/fixtures";
import { normDates, scoreAll, type ReplayScores } from "../../evals/cv-replay/score-cv-replay";
import { NO_RULES } from "@/lib/cv/parse";

const METRICS = ["name_accuracy", "headline_accuracy", "dates_accuracy", "roles_count_accuracy", "skills_precision", "skills_recall", "overall_score"] as const;

describe("CV reader on invented CVs", () => {
  const { scores, results } = scoreAll(FIXTURES);

  it("has enough cases, each invented", () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(12);
    expect(new Set(FIXTURES.map((f) => f.id)).size).toBe(FIXTURES.length);
    for (const f of FIXTURES) expect(f.text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []).toEqual((f.text.match(/[\w.+-]+@example\.test/g) ?? []));
  });

  it.each(METRICS)("%s is no lower than the baseline", (m) => {
    const misses = results.filter((r) => !r.name || !r.headline || !r.dates || !r.roles).map((r) => r.id);
    expect(scores[m as keyof ReplayScores], `now ${JSON.stringify(scores)}; CVs with a miss: ${misses.join(", ")}`).toBeGreaterThanOrEqual(baseline[m]);
  });

  it("scores the same with no learning rules as by default", () => {
    expect(scoreAll(FIXTURES, NO_RULES).scores).toEqual(scores);
  });

  it("can be raised by an approved rule, not lowered", () => {
    const withRules = scoreAll(FIXTURES, { headings: { "areas of expertise": "skills", "work history": "experience" }, skills: { add: ["Recruitment", "Payroll"], suppress: [] } }).scores;
    expect(withRules.skills_recall).toBeGreaterThan(scores.skills_recall);
    expect(withRules.overall_score).toBeGreaterThanOrEqual(scores.overall_score);
  });

  it("reads dates the way people write them", () => {
    expect(normDates("Apr 2020 to now")).toBe(normDates("Apr 2020 – Present"));
    expect(normDates("03/2020 - present")).toBe("03/2020 - present");
    expect(normDates("Jan 2019 till date")).toBe(normDates("Jan 2019 - Current"));
  });
});
