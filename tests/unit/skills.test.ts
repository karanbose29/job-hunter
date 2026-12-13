import { describe, expect, it } from "vitest";
import { addSkills, BUILT_IN_SKILLS, MAX_SKILL_LENGTH, searchSkills, skillsForWork, skillsInCv, splitSkills } from "@/lib/skills";

describe("built-in skill tags", () => {
  it("are unique in any capitals, short enough, and have no commas (a comma separates skills)", () => {
    expect(new Set(BUILT_IN_SKILLS.map((s) => s.toLowerCase())).size).toBe(BUILT_IN_SKILLS.length);
    expect(BUILT_IN_SKILLS.filter((s) => s.includes(",") || s.length > MAX_SKILL_LENGTH)).toEqual([]);
  });
  it("add typed skills once, in the built-in spelling, leaving existing ones alone", () => {
    expect(splitSkills("SQL, python\nsql,  Contract   farming ,")).toEqual(["SQL", "Python", "Contract farming"]);
    expect(addSkills(["strategy", "business"], "Strategy, p&l")).toEqual(["strategy", "business", "P&L"]);
  });
  it("suggest what the CV mentions, but not from ordinary words", () => {
    const found = skillsInCv("Led procurement and budgeting for a go-to-market team. We excel at growth and react to policy.");
    expect(found).toEqual(expect.arrayContaining(["Procurement", "Budgeting", "Go-to-market"]));
    for (const s of ["Excel", "Growth", "React", "Policy", "Go"]) expect(found).not.toContain(s);
  });
  it("suggest tags for the work wanted", () => {
    expect(skillsForWork("General Manager, Operations Director", [])).toEqual(expect.arrayContaining(["P&L", "Supply chain"]));
    expect(skillsForWork("General Manager", [])).not.toContain("Kubernetes");
    expect(skillsForWork("Florist", []).length).toBeGreaterThan(0);
    expect(skillsForWork("", ["sql", "Tableau"])).toContain("Power BI");
  });
  it("search from the start of a tag, then of a word in it", () => {
    expect(searchSkills("pow")[0]).toBe("Power BI");
    expect(searchSkills("management")).toContain("Vendor management");
    expect(searchSkills("r")[0]).toBe("R");
    expect(searchSkills(" ")).toEqual([]);
  });
});
