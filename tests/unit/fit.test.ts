import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { draftProfileFromText } from "@/lib/cv/parse";
import { assessFit, extractRequirements } from "@/lib/fit/assess";
import { preferencesSchema } from "@/lib/profile";

const profile = draftProfileFromText(readFileSync("fixtures/synthetic-cv.txt", "utf8"), new Date("2026-12-10")).data;
const description = readFileSync("fixtures/sample-job.txt", "utf8");
const job = { title: "Product Manager", company: "Acme Pay", location: "Bengaluru (Hybrid)", description };
const prefs = preferencesSchema.parse({ locations: "Bengaluru" });

describe("fit check", () => {
  it("finds requirement lines", () => {
    expect(extractRequirements(description)).toContain("5+ years of product management experience");
  });

  it("reads a short posting with no bullets sentence by sentence, skipping its headings", () => {
    const short = "Grow revenue by building partner alliances and expanding key accounts.\nRequired Candidate profile\nMBA with 15+ Yrs exp leading sales in a software company.\nStrong negotiation, team building and client relations.";
    expect(extractRequirements(short)).toEqual([
      "MBA with 15+ Yrs exp leading sales in a software company.",
      "Grow revenue by building partner alliances and expanding key accounts.",
      "Strong negotiation, team building and client relations.",
    ]);
  });

  it("backs strengths with approved facts and lists gaps honestly", () => {
    const r = assessFit(profile, prefs, job);
    const strength = (s: string) => r.strengths.find((x) => x.requirement.includes(s));
    // Total years are not years in product management: that stays unknown, with the related evidence named.
    expect(strength("5+ years")).toBeFalsy();
    expect(r.unknowns.find((u) => u.topic.includes("5+ years"))?.note).toMatch(/does not say how many of those years/);
    expect(strength("onboarding")?.evidence[0].fact_id).toMatch(/^F\d+$/);
    expect(strength("Location")).toBeTruthy();
    expect(r.gaps.some((g) => g.requirement.includes("Kubernetes"))).toBe(true);
    expect(r.gaps.every((g) => g.note.length > 0)).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/perfect match/i);
  });

  it("marks experience as unknown when the profile has no years", () => {
    const r = assessFit({ ...profile, years_experience: null }, prefs, job);
    expect(r.unknowns.some((u) => u.topic.includes("5+ years"))).toBe(true);
  });

  it("treats remote as needing an eligibility check", () => {
    const r = assessFit(profile, prefs, { ...job, location: "Remote" });
    expect(r.unknowns.some((u) => u.topic === "Location")).toBe(true);
  });

  it("flags a stretch when slightly short on years", () => {
    const r = assessFit({ ...profile, years_experience: 4 }, prefs, job);
    expect(r.stretch.is_stretch).toBe(true);
  });
});
