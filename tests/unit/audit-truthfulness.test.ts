/** Regression cases from the 10 Dec 2026 audit (JH-03, JH-05). */
import { describe, expect, it } from "vitest";
import { checkClaims, checkOriginal } from "@/lib/ai/handoff";
import { assessFit, extractRequirements } from "@/lib/fit/assess";
import { wantedPlaces } from "@/lib/fit/places";
import { emptyProfile, preferencesSchema, type Fact } from "@/lib/profile";

const F = (id: string, text: string): Fact => ({ id, kind: "experience", text });
const msgs = (text: string, ids: string[], facts: Fact[]) => checkClaims(text, ids, facts).map((c) => c.message).join(" | ");

describe("claim checks catch unsupported claims (JH-03)", () => {
  const reports = [F("F1", "Prepared weekly reports.")];
  it("flags results the fact never mentions", () => {
    expect(msgs("I increased revenue and profitability.", ["F1"], reports)).toMatch(/Results not in the cited facts: .*increased.*revenue.*profitability/);
  });
  it("flags a flipped meaning", () => {
    expect(msgs("Shipped the payments launch on time.", ["F1"], [F("F1", "The payments launch did not ship on time.")])).toMatch(/meaning has not flipped/);
  });
  it("flags a seniority or title upgrade", () => {
    expect(msgs("Senior analyst preparing weekly reports.", ["F1"], reports)).toMatch(/senior/);
  });
  it("still passes a faithful rewording", () => {
    expect(checkClaims("Prepared reports every week.", ["F1"], reports)).toEqual([]);
  });
  it("checks that the replaced line really is the cited fact", () => {
    expect(checkOriginal("Prepared weekly reports", ["F1"], reports)).toEqual([]);
    expect(checkOriginal("Ran the analytics team", ["F1"], reports)[0].message).toMatch(/not one of your cited facts/);
    expect(checkOriginal("", ["F1"], reports)).toEqual([]);
  });
});

describe("fit check (JH-05)", () => {
  const base = { ...emptyProfile(), full_name: "T", years_experience: 8, facts: [F("F1", "Marketing manager running brand campaigns")] };
  const job = (description: string, location = "Bengaluru") => ({ title: "Engineer", company: "Acme", location, description });

  it("does not turn total years into years in a specialist field", () => {
    const r = assessFit(base, preferencesSchema.parse({}), job("- 5+ years of Kubernetes engineering\n- Brand campaigns\n- Something else here"));
    expect(r.strengths.some((s) => s.requirement.includes("Kubernetes"))).toBe(false);
    expect(r.gaps.some((g) => g.requirement.includes("Kubernetes"))).toBe(true);
  });
  it("keeps specialist years unknown when there is related evidence", () => {
    const r = assessFit(base, preferencesSchema.parse({}), job("- 5+ years of marketing campaigns\n- a\n- b"));
    expect(r.strengths.some((s) => s.requirement.includes("5+ years"))).toBe(false);
    expect(r.unknowns.find((u) => u.topic.includes("5+ years"))?.note).toMatch(/"Marketing manager running brand campaigns"/);
    expect(r.unknowns.find((u) => u.topic.includes("5+ years"))?.note).not.toMatch(/\bF\d+\b/);
  });
  it("uses preferred locations before where the candidate lives", () => {
    const r = assessFit({ ...base, location: "Bangalore" }, preferencesSchema.parse({ locations: "Mumbai" }), job("x", "Bengaluru (Hybrid)"));
    expect(r.strengths.some((s) => s.requirement.startsWith("Location"))).toBe(false);
    expect(r.gaps.find((g) => g.requirement.startsWith("Location"))?.note).toMatch(/Mumbai/);
  });
  it("treats Bangalore and Bengaluru as the same place, and ignores 'Hybrid'", () => {
    expect([...wantedPlaces("Bangalore, Hybrid").ids]).toEqual(["Bengaluru"]);
    const r = assessFit(base, preferencesSchema.parse({ locations: "Bangalore" }), job("x", "Bengaluru (Hybrid)"));
    expect(r.strengths.some((s) => s.requirement.startsWith("Location"))).toBe(true);
    const hybridOnly = assessFit(base, preferencesSchema.parse({ locations: "Mumbai (Hybrid)" }), job("x", "Pune (Hybrid)"));
    expect(hybridOnly.strengths.some((s) => s.requirement.startsWith("Location"))).toBe(false);
  });
  it("counts a remote job abroad as a gap only for someone who chose remote in India", () => {
    const at = (locations: string) => assessFit(base, preferencesSchema.parse({ locations }), job("x", "Remote - Brazil"));
    expect(at("Remote in India").gaps.find((g) => g.requirement.startsWith("Location"))?.note).toMatch(/based in Brazil/);
    expect(at("Remote").gaps.some((g) => g.requirement.startsWith("Location"))).toBe(false);
  });
  it("counts a short bulleted requirement once", () => {
    const reqs = extractRequirements("- Strong SQL skills.\n- Python experience");
    expect(reqs.filter((r) => /sql/i.test(r))).toHaveLength(1);
  });
});

describe("next-action dates (JH-15)", () => {
  it("accepts real dates and rejects impossible ones", async () => {
    const { validDate } = await import("@/lib/services/applications");
    expect(validDate("")).toBeNull();
    expect(validDate("2026-12-31")).toBe("2026-12-31");
    expect(validDate("2027-02-30")).toBe("invalid");
    expect(validDate("31/12/2026")).toBe("invalid");
  });
});
