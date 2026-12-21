/** One fit score for every surface, and no percentage from too little text (src/lib/fit/score.ts). */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { fitPct, postingText } from "@/lib/fit/order";
import { MIN_FIT_TEXT, OPEN_TO_CHECK, fitOutcome, fitText, scoreJobFit } from "@/lib/fit/score";
import { htmlToText } from "@/lib/sources/html";
import { rankCandidates, type Candidate } from "@/lib/services/hunt";
import { scoreDrift } from "@/lib/services/sources";

const profile = profileDataSchema.parse({
  full_name: "Synthetic Candidate", location: "Bengaluru", years_experience: 9, skills: ["SQL", "A/B Testing", "Roadmapping"],
  facts: [
    { id: "F1", kind: "experience", text: "Led pricing experiments with A/B testing and SQL for a payments app" },
    { id: "F2", kind: "experience", text: "Owned the roadmap for lending products across three teams" },
  ],
});
const prefs = preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru", work_arrangement: "any" });
const job = (description: string) => ({ title: "Principal Product Manager", company: "Synthetic Foods", location: "Bengaluru", description });
const FULL = [
  "About the role",
  "• Own the roadmap for our lending products",
  "• Run A/B testing and pricing experiments with SQL",
  "• 8+ years of product management experience",
  "• Experience with Kubernetes and Kafka platforms",
  "• Strong stakeholder management across business teams",
].join("\n");

describe("scoreJobFit", () => {
  it("is what Jobs, Hunt and the job page all show for the same text", () => {
    const listed = scoreJobFit(profile, prefs, job(postingText({ catalog_jobs: { details: FULL } })));
    expect(listed.fitStatus).toBe("scored");
    // Hunt and the Jobs sort store fitPct; the job page re-reads a stored check with fitOutcome.
    expect(fitPct(profile, prefs, job(FULL))).toBe(listed.percentage);
    expect(fitOutcome(listed.assessment, FULL, profile)).toEqual(listed);
    // The same posting with Windows line ends or extra spacing scores the same.
    expect(scoreJobFit(profile, prefs, job(FULL.replace(/\n/g, "\r\n  "))).percentage).toBe(listed.percentage);
    expect(listed.matchedSkills).toEqual(expect.arrayContaining(["SQL", "A/B Testing"]));
    expect(listed.missingSkills).toEqual(expect.arrayContaining(["Kubernetes", "Kafka"]));
    expect(listed.gapNotes.some((g) => /Kubernetes/.test(g))).toBe(true);
    expect(listed.displayLabel).toBe(`Fit: ${listed.percentage}% ${listed.bucket}`);
  });

  it("gives no percentage for a posting with no description, or too little of one", () => {
    // What a SmartRecruiters job had to go on: no text, only its department.
    for (const description of ["", postingText({ department: "Product Management", summary: "", catalog_jobs: { details: "" } })]) {
      const fit = scoreJobFit(profile, prefs, job(description));
      expect(fit).toMatchObject({ fitStatus: "insufficient_text", percentage: null, bucket: null, displayLabel: OPEN_TO_CHECK });
      expect(fitPct(profile, prefs, job(description))).toBeNull();
    }
    // Long enough, but with fewer than 3 requirements.
    const thin = "We are a fast growing company. ".repeat(10).trim();
    expect(thin.length).toBeGreaterThanOrEqual(MIN_FIT_TEXT);
    expect(scoreJobFit(profile, prefs, job(thin)).percentage).toBeNull();
    // Three requirements but under 200 characters.
    expect(scoreJobFit(profile, prefs, job("• Own the roadmap\n• Run SQL analyses\n• Write specs")).percentage).toBeNull();
  });

  it("sorts jobs it could not score below every scored job", () => {
    const c = (id: string, fit_pct: number | null): Candidate => ({ id, title: "PM", company: "X", match_level: "meets", match: null, first_seen_at: "2026-12-20T00:00:00Z", fit_pct });
    expect(rankCandidates([c("empty", fitPct(profile, prefs, job(""))), c("low", 10), c("high", 80)]).map((x) => x.id)).toEqual(["high", "low", "empty"]);
  });

  it("keeps the line breaks that mark bullets, from HTML to the text scored", () => {
    const text = fitText(htmlToText("<p>About&nbsp;us</p><ul><li>Own the   roadmap</li><li>Run SQL</li></ul><br><br><br><p>Apply</p>"));
    expect(text).toBe("About us\n• Own the roadmap\n• Run SQL\n\nApply");
    expect(fitText("a\r\n\r\n\r\n\r\nb\t c")).toBe("a\n\nb c");
  });

  it("notes a fit % that changed once the full description was read, by points and board only", () => {
    expect(scoreDrift(100, 16, "smartrecruiters")).toEqual({ provider: "smartrecruiters", delta: -84, before: "scored", after: "scored" });
    expect(scoreDrift(null, 40, "lever")).toEqual({ provider: "lever", delta: 0, before: "open", after: "scored" });
    expect(scoreDrift(60, 70, "lever")).toBeNull();
    expect(scoreDrift(null, null, "lever")).toBeNull();
  });
});

describe("one way to score fit", () => {
  // Every page and service gets its fit % from src/lib/fit/score.ts, so two surfaces can never disagree again.
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
  it("no page or service works out a fit % with the lower-level functions", () => {
    const direct = [...files("src/app"), ...files("src/lib/services"), ...files("src/components")]
      .filter((f) => /\b(?:assessFit|fitScore)\s*\(/.test(readFileSync(f, "utf8")));
    expect(direct).toEqual([]);
  });
  it("the extension preview uses no AI", () => {
    expect(readFileSync("src/lib/services/fit-preview.ts", "utf8")).not.toMatch(/@\/lib\/ai\b|anthropic|hosted/i);
  });
});
