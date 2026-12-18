/** The CV reader with rules an admin approved: headings placed, skills found and suppressed. Invented CV only. */
import { describe, expect, it } from "vitest";
import { draftProfileFromText, NO_RULES, unplacedHeadings, type ReaderRules } from "@/lib/cv/parse";
import { skillsFoundInCv, withoutSuppressed } from "@/lib/skills";

const CV = [
  "Ravi Kumar", "ravi.kumar@example.test | +91 90000 00000",
  "Summary", "Operations lead for food processing plants.",
  "Domain Knowledge", "Cold Chain Logistics, Excel, Kiln Firing",
  "Experience", "Plant Manager, Synthetic Foods Pvt Ltd", "Jan 2018 - Present", "- Ran two lines with Excel reports and SAP.",
].join("\n");

const rules = (r: Partial<ReaderRules>): ReaderRules => ({ ...NO_RULES, ...r, skills: { ...NO_RULES.skills, ...r.skills } });

describe("CV reader rules", () => {
  it("change nothing when there are none", () => {
    expect(draftProfileFromText(CV, new Date(), NO_RULES)).toEqual(draftProfileFromText(CV));
    expect(unplacedHeadings(CV, [])).toContain("Domain Knowledge");
  });

  it("place an approved heading in its section, and stop reporting it", () => {
    const r = rules({ headings: { "domain knowledge": "skills" } });
    const d = draftProfileFromText(CV, new Date(), r).data;
    expect(d.skills).toEqual(expect.arrayContaining(["Cold Chain Logistics", "Kiln Firing"]));
    expect(unplacedHeadings(CV, [], r)).not.toContain("Domain Knowledge");
  });

  it("suppress a skill wherever it was found", () => {
    const r = rules({ headings: { "domain knowledge": "skills" }, skills: { add: [], suppress: ["excel"] } });
    expect(draftProfileFromText(CV, new Date(), r).data.skills).not.toContain("Excel");
    expect(withoutSuppressed(["Excel", "SAP"], r.skills)).toEqual(["SAP"]);
  });

  it("find an approved skill in CV text, without the section", () => {
    expect(skillsFoundInCv(CV)).not.toContain("Kiln Firing");
    expect(skillsFoundInCv(CV, { add: ["Kiln Firing"], suppress: [] })).toContain("Kiln Firing");
    expect(skillsFoundInCv(CV, { add: [], suppress: ["sap"] })).not.toContain("SAP");
  });
});
