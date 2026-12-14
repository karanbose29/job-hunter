import { describe, expect, it } from "vitest";
import { matchPosting, parsePay, rolePhrases, skillsIn, type PostingFacts } from "@/lib/fit/match";
import { emptyProfile, preferencesSchema, type Preferences } from "@/lib/profile";

const profile = { ...emptyProfile(), location: "Bengaluru" };
const prefs = (p: Partial<Preferences> = {}) => preferencesSchema.parse({ desired_roles: "Product Manager, Program Manager", locations: "Bangalore, Pune", work_arrangement: "hybrid", salary_preference: "₹40 LPA", ...p });
const job = (j: Partial<PostingFacts> = {}): PostingFacts => ({ title: "Senior Product Manager, Payments", location: "Bengaluru, India", workplace: "hybrid", compensation: "₹45L - ₹60L", ...j });
const crit = (m: ReturnType<typeof matchPosting>, topic: string) => m.criteria.find((c) => c.topic === topic)!;

describe("B3 pay reading", () => {
  it("reads common Indian and international formats", () => {
    expect(parsePay("₹40L - ₹55L")).toEqual({ currency: "INR", min: 4_000_000, max: 5_500_000, period: "year" });
    expect(parsePay("40 LPA")).toEqual({ currency: "INR", min: 4_000_000, max: 4_000_000, period: "year" });
    expect(parsePay("INR 3,000,000 to 4,500,000 per-year-salary")).toMatchObject({ currency: "INR", min: 3_000_000, max: 4_500_000 });
    expect(parsePay("$172K - $280K")).toEqual({ currency: "USD", min: 172_000, max: 280_000, period: "year" });
    expect(parsePay("Rs 2.5 lakh per month")).toEqual({ currency: "INR", min: 250_000, max: 250_000, period: "month" });
    expect(parsePay("₹1.2 Cr")).toMatchObject({ min: 12_000_000 });
  });

  it("leaves unreadable pay unknown", () => {
    for (const t of ["competitive", "40", "$50 per hour", "DOE", ""]) expect(parsePay(t), t).toBeNull();
  });
});

describe("B3 matching", () => {
  it("meets when role, place, arrangement and pay all match", () => {
    const m = matchPosting(job(), profile, prefs());
    expect(m.level).toBe("meets");
    expect(m.criteria.map((c) => c.result)).toEqual(["meets", "meets", "meets", "meets", "unknown"]); // the profile lists no skills
    expect(m.to_check).toBe(0);
  });

  it("splits desired roles and keeps seniority from blocking a match", () => {
    expect(rolePhrases("Product Manager; Program Manager or Head of Ops")).toEqual(["Product Manager", "Program Manager", "Head of Ops"]);
    expect(crit(matchPosting(job({ title: "Program Manager II" }), profile, prefs()), "Role").result).toBe("meets");
    expect(crit(matchPosting(job({ title: "Product Lead" }), profile, prefs()), "Role").result).toBe("partly");
    expect(crit(matchPosting(job({ title: "Data Engineer" }), profile, prefs()), "Role").result).toBe("misses");
  });

  it("never relaxes pay: below is a miss, another currency is unknown, a range reaching it only at the top is partial", () => {
    expect(crit(matchPosting(job({ compensation: "₹25L - ₹35L" }), profile, prefs()), "Pay").result).toBe("misses");
    expect(matchPosting(job({ compensation: "₹25L - ₹35L" }), profile, prefs()).level).toBe("misses");
    const usd = crit(matchPosting(job({ compensation: "$172K - $280K" }), profile, prefs()), "Pay");
    expect(usd.result).toBe("unknown");
    expect(usd.note).toMatch(/Not converted/);
    expect(crit(matchPosting(job({ compensation: "₹30L - ₹45L" }), profile, prefs()), "Pay").result).toBe("partly");
    expect(crit(matchPosting(job({ compensation: "Rs 4 lakh per month" }), profile, prefs()), "Pay").result).toBe("meets");
    expect(crit(matchPosting(job({ compensation: null }), profile, prefs()), "Pay").result).toBe("unknown");
    expect(crit(matchPosting(job(), profile, prefs({ salary_preference: "good pay" })), "Pay").note).toMatch(/could not be read/);
  });

  it("keeps unknowns unknown and counts them as things to check, not matches", () => {
    const m = matchPosting(job({ location: null, workplace: null, compensation: null }), profile, prefs());
    expect(m.criteria.slice(1, 4).map((c) => c.result)).toEqual(["unknown", "unknown", "unknown"]);
    expect(m.level).toBe("meets");
    expect(m.to_check).toBe(3);
    const blank = matchPosting(job(), profile, preferencesSchema.parse({}));
    expect(blank.criteria.map((c) => c.result)).toEqual(["unknown", "meets", "unknown", "unknown", "unknown"]);
    expect(blank.level).toBe("partly");
  });

  it("checks location and remote eligibility only from what is stated", () => {
    expect(crit(matchPosting(job({ location: "Mumbai" }), profile, prefs()), "Location").result).toBe("misses");
    expect(crit(matchPosting(job({ location: "Remote (India)", workplace: "remote" }), profile, prefs()), "Location").result).toBe("meets");
    // Remote within another country is to check, as it is when no country is stated.
    const us = crit(matchPosting(job({ location: "Remote (US)", workplace: "remote" }), profile, prefs()), "Location");
    expect(us.result).toBe("unknown");
    expect(us.note).toMatch(/Remote, based in US .*Check that they hire from India/);
    expect(crit(matchPosting(job({ location: "Remote", workplace: "remote" }), profile, prefs()), "Location").result).toBe("unknown");
    expect(crit(matchPosting(job({ location: "Remote - APAC", workplace: "remote" }), profile, prefs()), "Location").result).toBe("unknown");
    expect(crit(matchPosting(job({ location: "Pune" }), profile, prefs({ locations: "" })), "Location").result).toBe("misses");
    expect(crit(matchPosting(job({ location: "Pune" }), { ...profile, location: "" }, prefs({ locations: "" })), "Location").result).toBe("unknown");
  });

  it("leaves out remote jobs based abroad only for someone who chose remote in India", () => {
    const at = (location: string, locations: string) => crit(matchPosting(job({ location, workplace: "remote" }), profile, prefs({ locations })), "Location");
    for (const j of ["Remote (US)", "Remote - California", "Brazil", "Remote, Singapore", "London, UK", "Remote - Colombia", "CO-Colombia-Remote", "Remote - Sweden"]) {
      expect(at(j, "Bengaluru, Remote in India"), j).toMatchObject({ result: "misses", note: expect.stringContaining("You chose remote in India") });
      for (const w of ["Bengaluru, Remote", "Bengaluru, Remote (worldwide)", "Remote in India, Remote (worldwide)", "Bengaluru"]) expect(at(j, w).result, `${j} / ${w}`).toBe("unknown");
    }
    // Nothing that could be open to India is left out, and neither is a place abroad they also chose.
    for (const j of ["Remote", "Remote - APAC", "Remote, Global", "Remote - Bengaluru", "US; Remote - Pune"]) expect(at(j, "Remote in India").result, j).toBe("unknown");
    expect(at("Remote (US or India)", "Remote in India").result).toBe("meets");
    expect(at("Dubai, Remote", "Remote in India, Dubai").result).toBe("unknown");
  });

  it("compares work arrangement exactly", () => {
    expect(crit(matchPosting(job({ workplace: "onsite" }), profile, prefs()), "Work arrangement").result).toBe("misses");
    expect(crit(matchPosting(job({ workplace: "onsite" }), profile, prefs({ work_arrangement: "any" })), "Work arrangement").result).toBe("meets");
    expect(crit(matchPosting(job(), profile, prefs({ work_arrangement: "" })), "Work arrangement").result).toBe("unknown");
  });
});

describe("Skills check", () => {
  const skilled = { ...profile, skills: ["SQL", "A/B testing", "C++", "R", "Go", "Stakeholder management"] };
  const long = (s: string) => s + " " + "Lorem ipsum dolor sit amet. ".repeat(20);

  it("finds skills as whole phrases, ignoring case and a plural, with short skills matched exactly", () => {
    expect(skillsIn("We use sql, run a/b testing and write C++ daily. Stakeholder  management matters.", skilled.skills))
      .toEqual(["SQL", "A/B testing", "C++", "Stakeholder management"]);
    expect(skillsIn("Let's go! Our R&D team", ["Go", "R"])).toEqual(["R"]);
    expect(skillsIn("Experience with Go and R required", ["Go", "R"])).toEqual(["Go", "R"]);
    expect(skillsIn("NoSQL stores", ["SQL"])).toEqual([]);
  });

  it("meets with three skills, partly with one or two, and is shown apart from the preferences", () => {
    const m = matchPosting(job({ text: long("SQL, A/B testing and stakeholder management.") }), skilled, prefs());
    expect(crit(m, "Skills").result).toBe("meets");
    expect(m.skills).toEqual(["SQL", "A/B testing", "Stakeholder management"]);
    expect(m.level).toBe("meets");
    expect(crit(matchPosting(job({ text: long("SQL only.") }), skilled, prefs()), "Skills").result).toBe("partly");
  });

  it("never lowers the match: no skills in the full text is noted, a short summary is one to check", () => {
    const none = matchPosting(job({ text: long("Nothing relevant.") }), skilled, prefs());
    expect(crit(none, "Skills").result).toBe("misses");
    expect(none.level).toBe("meets");
    expect(none.to_check).toBe(0);
    expect(crit(matchPosting(job({ text: "Short summary." }), skilled, prefs()), "Skills").result).toBe("unknown");
    expect(crit(matchPosting(job(), profile, prefs()), "Skills").note).toMatch(/Add skills/);
  });
});
