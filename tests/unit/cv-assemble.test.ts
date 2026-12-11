import mammoth from "mammoth";
import { describe, expect, it } from "vitest";
import { assembleCv, cvText } from "@/lib/cv/assemble";
import { renderCvDocx } from "@/lib/docx";
import { profileDataSchema, type ProfileData } from "@/lib/profile";

// The synthetic CV in fixtures/synthetic-cv.txt, as approved profile facts.
const profile: ProfileData = profileDataSchema.parse({
  full_name: "Asha Rao",
  headline: "Senior Product Manager",
  email: "asha.rao@example.com",
  phone: "+91 90000 00000",
  location: "Bengaluru",
  skills: ["Product discovery", "Roadmapping", "SQL"],
  facts: [
    { id: "F1", kind: "summary", text: "Product manager with B2B SaaS and payments experience." },
    { id: "F2", kind: "experience", text: "Senior Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present" },
    { id: "F3", kind: "achievement", text: "Owned the merchant onboarding roadmap and cut onboarding time from 9 days to 4 days" },
    { id: "F4", kind: "achievement", text: "Ran discovery interviews with 40 merchants" },
    { id: "F5", kind: "experience", text: "Product Analyst, Northwind Retail, Mumbai, Jul 2017 - Dec 2020" },
    { id: "F6", kind: "achievement", text: "Built SQL dashboards in Looker for category managers" },
    { id: "F7", kind: "education", text: "MBA, Indian Institute of Management Kozhikode, 2015 - 2017" },
    { id: "F8", kind: "certification", text: "Certified Scrum Product Owner" },
    { id: "F9", kind: "skill", text: "sql" },
    { id: "F10", kind: "skill", text: "A/B testing" },
  ],
});

describe("B3 complete CV", () => {
  it("assembles every approved section in CV order without changing anything", () => {
    const before = JSON.stringify(profile);
    const cv = assembleCv(profile);
    expect(JSON.stringify(profile)).toBe(before);
    expect(cv).toMatchObject({ name: "Asha Rao", headline: "Senior Product Manager", contact: ["asha.rao@example.com", "+91 90000 00000", "Bengaluru"], applied: 0, unplaced: [] });
    expect(cv.experience.map((r) => r.role?.title)).toEqual(["Senior Product Manager", "Product Analyst"]);
    expect(cv.experience[0].role).toMatchObject({ where: "Lumen Payments, Bengaluru", dates: "Jan 2021 to now" });
    expect(cv.experience[0].lines.map((l) => l.text)).toEqual([profile.facts[2].text, profile.facts[3].text]);
    expect(cv.education).toEqual([{ text: "MBA, Indian Institute of Management Kozhikode", sub: "", dates: "2015 to 2017" }]);
    expect(cv.skills).toEqual(["Product discovery", "Roadmapping", "sql", "A/B testing"]);
    expect(cv.certifications.map((l) => l.text)).toEqual(["Certified Scrum Product Owner"]);
  });

  it("applies accepted lines only where they match exactly, and reports the rest", () => {
    const cv = assembleCv(profile, [
      { original: "Ran discovery interviews with 40 merchants", proposed: "Interviewed 40 merchants to set quarterly priorities", fact_ids: ["F4"] },
      { original: "Built SQL dashboards in Looker", proposed: "Something close but not exact", fact_ids: ["F6"] },
      { original: "", proposed: "Shipped a self-serve KYC flow with 8 engineers", fact_ids: ["F3"] },
      { original: "", proposed: "Cites a fact that does not exist", fact_ids: ["F99"] },
      { original: "Ran discovery interviews with 40 merchants", proposed: "A second change to the same line", fact_ids: ["F4"] },
    ]);
    expect(cv.applied).toBe(2);
    expect(cv.unplaced.map((u) => u.proposed)).toEqual(["Something close but not exact", "Cites a fact that does not exist", "A second change to the same line"]);
    // The new line goes at the end of the role it cites, not into the middle of its heading.
    expect(cv.experience[0].lines.map((l) => [l.text, l.changed])).toEqual([
      [profile.facts[2].text, false],
      ["Interviewed 40 merchants to set quarterly priorities", true],
      ["Shipped a self-serve KYC flow with 8 engineers", true],
    ]);
    expect(cv.experience[1].lines.map((l) => l.text)).toEqual(["Built SQL dashboards in Looker for category managers"]);
  });

  it("writes plain text in reading order", () => {
    const text = cvText(assembleCv(profile));
    const order = ["Asha Rao", "SUMMARY", "EXPERIENCE", "Senior Product Manager, Lumen Payments, Bengaluru (Jan 2021 to now)", "• Owned the merchant", "Product Analyst", "EDUCATION", "CERTIFICATIONS", "SKILLS"];
    const at = order.map((o) => text.indexOf(o));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("produces a Word file whose extracted text is the CV, in order, with nothing from the wording sheet", async () => {
    const cv = assembleCv(profile, [{ original: "Ran discovery interviews with 40 merchants", proposed: "Interviewed 40 merchants to set quarterly priorities", fact_ids: ["F4"] }]);
    const file = await renderCvDocx(cv, { title: "CV: Asha Rao", description: "test" });
    const { value } = await mammoth.extractRawText({ buffer: file });
    const flat = value.replace(/\s+/g, " ");
    const order = ["Asha Rao", "Senior Product Manager", "asha.rao@example.com", "SUMMARY", "EXPERIENCE", "Lumen Payments", "Jan 2021 to now", "Interviewed 40 merchants", "Product Analyst", "EDUCATION", "Kozhikode", "SKILLS", "A/B testing"];
    const at = order.map((o) => flat.indexOf(o));
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(flat).not.toMatch(/Replaces|Ran discovery interviews|Job Hunter/);
  });
});
