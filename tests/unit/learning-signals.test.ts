/** Learning signals worked out in code: the CV comparison, labels, edit ratios and the admin summary. Synthetic data only. */
import { describe, expect, it, vi } from "vitest";
import { unplacedHeadings } from "@/lib/cv/parse";
import { readLearning } from "@/lib/admin-learning";
import { profileDataSchema } from "@/lib/profile";
import { cvCorrection, draftEditSignal, editRatio, externalJobSignal, fileExtOf, shortLabel } from "@/lib/services/learning";

vi.mock("server-only", () => ({}));

const base = {
  full_name: "Ravi Menon", headline: "Chief Operating Officer", email: "ravi@example.test", phone: "+91 90000 11111", years_experience: 15,
  facts: [
    { id: "F1", kind: "experience", text: "Chief Operating Officer, Tidewater Freight, Mumbai, 2019 - Present" },
    { id: "F2", kind: "achievement", text: "Full P&L responsible for a 400-person logistics business" },
    { id: "F3", kind: "experience", text: "Head of Operations, Kestrel Ports, Chennai, 2012 - 2019" },
    { id: "F4", kind: "achievement", text: "Led change management for the move to SAP" },
  ],
};
const drafted = profileDataSchema.parse({ ...base, full_name: "Ravi", skills: ["P&L", "SAP", "Change management"] });
const approved = profileDataSchema.parse({
  ...base, skills: ["P&L", "sap", "Power plant operations", "Vendor management"],
  facts: [...base.facts, { id: "F5", kind: "experience", text: "Plant Manager, Orchid Power, Pune, 2008 - 2012" }],
});
const cvText = ["Ravi Menon", "Chief Operating Officer", "Domain Knowledge", "P&L, SAP", "Experience", "Tidewater Freight", "Full P&L responsible", "LANGUAGES AND TOOLS", "SAP"].join("\n");

describe("the CV comparison", () => {
  const { metrics, signals } = cvCorrection(drafted, approved, cvText, "doc");
  it("counts what was kept, changed and added, field by field", () => {
    expect(metrics).toEqual({
      file_ext: "doc", name_correct: false, headline_correct: true, dates_correct: false,
      skills_drafted: 3, skills_kept: 2, skills_removed: 1, skills_added: 2, roles_manual: 1,
    });
  });
  it("labels missed headings, skills added that are not on our list, and skills removed", () => {
    const by = (t: string) => signals.filter((s) => s.type === t).map((s) => s.display);
    expect(by("cv_heading_unmatched")).toEqual(expect.arrayContaining(["Domain Knowledge"]));
    expect(by("cv_skill_added")).toEqual(["Power plant operations"]);
    expect(by("cv_skill_removed")).toEqual(["Change management"]);
    expect(signals.every((s) => s.meta?.file_ext === "doc")).toBe(true);
  });
  it("never labels the candidate's name, employer, contact details or a sentence", () => {
    const all = JSON.stringify(signals);
    for (const s of ["Ravi", "Tidewater", "example.test", "90000", "400-person"]) expect(all).not.toContain(s);
  });
  it("leaves out unknown fields instead of guessing", () => {
    const empty = profileDataSchema.parse({ full_name: "", headline: "", skills: [], facts: [] });
    expect(cvCorrection(empty, empty, "", "pdf").metrics).toMatchObject({ name_correct: null, headline_correct: null, dates_correct: null });
  });
});

describe("headings the reader could not place", () => {
  it("finds headings in capitals or Title Case, skipping known ones and the candidate's own names", () => {
    const text = ["Asha Rao", "Key Strengths", "Domain Knowledge", "Stakeholder work", "CORE EXPERTISE", "Skills", "Lumen Payments", "Product Manager", "Built things"].join("\n");
    expect(unplacedHeadings(text, ["Asha Rao", "Lumen Payments"])).toEqual(["Domain Knowledge"]);
  });
});

describe("labels", () => {
  it("keep only short labels", () => {
    expect(shortLabel("  Areas  of Expertise ")).toBe("Areas of Expertise");
    for (const bad of ["asha@example.test", "+91 98765 43210", "https://example.test", "www.example.test", "one two three four five six seven", "x".repeat(81), ""]) expect(shortLabel(bad)).toBeNull();
  });
  it("name the file type", () => {
    expect(fileExtOf("application/msword")).toBe("doc");
    expect(fileExtOf("image/png")).toBe("other");
    expect(fileExtOf(null)).toBe("other");
  });
});

describe("employers saved from outside the catalog", () => {
  it("keep the name, the site and any job board, and skip a job with no company yet", () => {
    expect(externalJobSignal("Harbour Labs", "https://www.harbour.example.test/careers/1")).toEqual({ type: "external_job_company", label: "harbour labs", display: "Harbour Labs", meta: { host: "harbour.example.test" } });
    expect(externalJobSignal("Harbour Labs", "https://boards.greenhouse.io/harbourlabs/jobs/1")?.meta).toEqual({ host: "boards.greenhouse.io", provider: "greenhouse", board: "harbourlabs" });
    expect(externalJobSignal("Company not added yet", "https://www.linkedin.com/jobs/view/4123456789/")).toBeNull();
  });
});

describe("draft edits", () => {
  it("measure how much changed by words, from 0 to 1", () => {
    expect(editRatio("I led the launch", "I led the launch")).toBe(0);
    expect(editRatio("one two three four", "five six seven eight")).toBe(1);
    expect(editRatio("a b c d e f g h i j", "a b c d e f g h i k")).toBe(0.1);
  });
  it("are recorded only when 15% or more changed, as a number", () => {
    expect(draftEditSignal("answer", "a b c d e f g h i j", "a b c d e f g h i k")).toBeNull();
    expect(draftEditSignal("cover letter", "Dear team I like this role", "Hello I would love to join")).toEqual({ type: "draft_edited", label: "cover letter", meta: { kind: "cover letter", edit_ratio: expect.any(Number) } });
  });
});

describe("the admin summary", () => {
  it("is read defensively", () => {
    expect(readLearning(null)).toEqual({ since: null, accuracy: [], ready: [] });
    expect(readLearning({ since: "2026-12-18T00:00:00Z", accuracy: [{ file_ext: "pdf", cvs: 4, name: 75, headline: null, dates: 100, skills_kept: 60, skills_added: 3, roles_manual: 1 }], ready: [{ type: "cv_skill_added", labels: 2, top: { label: "Power plant operations", people: 4 } }, { type: "x" }] }))
      .toEqual({
        since: "2026-12-18T00:00:00Z",
        accuracy: [{ file_ext: "pdf", cvs: 4, name: 75, headline: null, dates: 100, skills_kept: 60, skills_added: 3, roles_manual: 1 }],
        ready: [{ type: "cv_skill_added", labels: 2, top: { label: "Power plant operations", people: 4 } }, { type: "x", labels: 0, top: null }],
      });
  });
});
