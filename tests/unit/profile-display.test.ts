import { describe, expect, it } from "vitest";
import { groupExperience, isRoleLine, sectionOf, splitRoleLine, splitTrailingDates } from "@/lib/profile-display";

const f = (kind: "experience" | "achievement" | "education" | "summary", text: string) => ({ kind, text });

describe("profile display grouping", () => {
  it("recognises role lines and splits them", () => {
    expect(isRoleLine("Senior Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present")).toBe(true);
    expect(splitRoleLine("Senior Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present"))
      .toEqual({ title: "Senior Product Manager", where: "Lumen Payments, Bengaluru", dates: "Jan 2021 to now" });
    expect(splitRoleLine("Product Analyst, Northwind Retail, Mumbai, Jul 2017 – Dec 2020").dates).toBe("Jul 2017 to Dec 2020");
  });

  it("does not treat achievements with numbers or years as role lines", () => {
    expect(isRoleLine("Ran A/B tests on checkout that increased conversion by 3%")).toBe(false);
    expect(isRoleLine("Built the strategy, approved by the board in March 2023")).toBe(false);
    expect(isRoleLine("Grew sign-ups by 60%, from 2019 to 2021")).toBe(false); // one comma only
  });

  it("groups lines under the role above them and keeps order", () => {
    const facts = [
      f("summary", "Product manager"),
      f("experience", "Senior PM, Lumen, Bengaluru, 2021 - now"),
      f("experience", "Owned onboarding"),
      f("achievement", "Cut onboarding from 9 to 4 days"),
      f("education", "MBA, IIM Kozhikode, 2015 - 2017"),
      f("experience", "Analyst, Northwind, Mumbai, 2017 - 2020"),
      f("experience", "Built dashboards"),
    ];
    const g = groupExperience(facts);
    expect(g.map((x) => [x.head?.text ?? null, x.lines.map((l) => l.text)])).toEqual([
      ["Senior PM, Lumen, Bengaluru, 2021 - now", ["Owned onboarding", "Cut onboarding from 9 to 4 days"]],
      ["Analyst, Northwind, Mumbai, 2017 - 2020", ["Built dashboards"]],
    ]);
  });

  it("falls back to a headless group when no role line is found", () => {
    const g = groupExperience([f("experience", "Grew organic sign-ups by 60%"), f("experience", "Ran paid search")]);
    expect(g).toHaveLength(1);
    expect(g[0].head).toBeNull();
    expect(g[0].lines).toHaveLength(2);
  });

  it("splits trailing dates from education lines", () => {
    expect(splitTrailingDates("MBA, Indian Institute of Management Kozhikode, 2015 - 2017"))
      .toEqual({ text: "MBA, Indian Institute of Management Kozhikode", dates: "2015 to 2017" });
    expect(splitTrailingDates("Certified Supply Chain Professional (CSCP), 2019")).toEqual({ text: "Certified Supply Chain Professional (CSCP)", dates: "2019" });
    expect(splitTrailingDates("BBA, Symbiosis, Pune")).toEqual({ text: "BBA, Symbiosis, Pune", dates: "" });
  });

  it("maps fact kinds to page sections", () => {
    expect(sectionOf("achievement")).toBe("experience");
    expect(sectionOf("certification")).toBe("education");
    expect(sectionOf("skill")).toBe("skills");
  });
});
