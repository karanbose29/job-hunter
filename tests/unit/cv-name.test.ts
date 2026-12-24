import { describe, expect, it } from "vitest";
import { draftProfileFromText, pdfPageText, unspace } from "@/lib/cv/parse";
import { warningSection, warningsLeft } from "@/lib/cv/warnings";

const now = new Date("2026-12-24");
const read = (lines: string[], who = {}) => draftProfileFromText(lines.join("\n"), now, undefined, who);
const JOB = ["Harbour Stone", "Operations Planner - Store Openings - Mar 2017 – Present Day", "• Opened 12 stores in 3 cities"];

describe("letters set apart for looks", () => {
  it("puts them back into words and leaves ordinary lines alone", () => {
    expect(unspace("W O R K   E X P E R I E N C E")).toBe("WORK EXPERIENCE");
    expect(unspace("9 1 - 9 00 0 0 1 1 1 2 2")).toBe("91-9000011122");
    for (const l of ["Harbour Stone", "A | B | C | D", "C, R, SQL and Python", "Plan A to B in 3 of 5 cities", "J. R. D. Example"]) expect(unspace(l)).toBe(l);
  });

  it("reads a CV whose name, headings and phone are spaced out, even with the gaps between words lost", () => {
    const { data, warnings } = read(["A S H A V E R M A", "9 1 - 9 00 0 0 1 1 1 2 2", "a s h a . v e r m a @ e x a m p l e . c o m",
      "W O R K E X P E R I E N C E", ...JOB, "E D U C A T I O N", "B.Com, Example University, 2014", "K E Y S K I L L S", "SQL, Excel, Jira"]);
    expect(data).toMatchObject({ full_name: "Asha Verma", phone: "91-9000011122", email: "asha.verma@example.com", skills: ["SQL", "Excel", "Jira"] });
    expect(data.years_experience).toBeGreaterThan(8);
    expect(data.facts.map((f) => f.kind)).toEqual(["experience", "experience", "experience", "education"]);
    expect(warnings.some((w) => /experience section|name/.test(w))).toBe(false);
  });

  it("uses the width of the gaps in a PDF, whether letters come together or one at a time", () => {
    const item = (str: string, x: number, width: number, hasEOL = false) => ({ str, transform: [1, 0, 0, 1, x, 700], width, height: 12, hasEOL });
    expect(pdfPageText([item("A S H A", 6, 60), item(" ", 66, 24), item("V E R M A", 90, 70)], 600)).toBe("ASHA  VERMA");
    let x = 0;
    const letters = [..."WORK LIFE"].flatMap((c) => { if (c === " ") { x += 10; return []; } const i = [item(c, x, 6), item(" ", x + 6, 4)]; x += 10; return i; });
    expect(pdfPageText(letters, 600)).toBe("WORK  LIFE");
  });
});

describe("whose CV it is", () => {
  it("never takes an employer for the name", () => {
    expect(read(JOB).data.full_name).toBe("");
    expect(read(JOB).warnings).toContain("Could not find your name. Please add it.");
    expect(read([...JOB, "asha.verma@example.com"]).data.full_name).toBe("");
  });

  it("uses the name on the account when the CV's cannot be found, and says so", () => {
    const { data, warnings } = read(JOB, { accountName: "Asha Verma" });
    expect(data.full_name).toBe("Asha Verma");
    expect(warnings.find((w) => /your name/.test(w))).toMatch(/name on your account, Asha Verma/);
  });

  it.each([
    ["an employer first and the name in a side column", [...JOB, "CONTACT", "Asha Verma", "asha.verma@example.com"], {}, "Asha Verma"],
    ["a title above the name", ["Curriculum Vitae", "Program Manager", "Asha Verma", "asha.verma@example.com", "Experience", ...JOB], {}, "Asha Verma"],
    ["one name only", ["Karthik", "karthik91@example.com", "Experience", ...JOB], {}, "Karthik"],
    ["initials", ["R. K. Subramaniam", "subramaniam.rk@example.com", "Experience", ...JOB], {}, "R. K. Subramaniam"],
    ["accents", ["José Fernandes", "jose.f@example.com", "Experience", ...JOB], {}, "José Fernandes"],
    ["only the file's name to go by", ["Regional Sales", "Asha Verma", "Experience", ...JOB], { fileName: "AshaVerma_Resume_2026.pdf" }, "Asha Verma"],
    ["an unrelated email", ["Asha Verma", "sunny.days@example.com", "Experience", ...JOB], {}, "Asha Verma"],
  ])("finds it with %s", (_, lines, who, name) => {
    expect(read(lines, who).data.full_name).toBe(name);
  });

  it("asks for a check when nothing bears the name out", () => {
    expect(read(["Asha Verma", "sunny.days@example.com", "Experience", ...JOB]).warnings).toContain("We read your name as Asha Verma. Check your name.");
    expect(read(["Asha Verma", "asha@example.com", "Experience", ...JOB]).warnings.some((w) => /name/.test(w))).toBe(false);
  });

  it("keeps dates out of the headline", () => {
    expect(read(["Asha Verma", "asha@example.com", "Program Manager (2019 - Present)", "Experience", ...JOB]).data.headline).toBe("Program Manager");
  });
});

describe("the reader's notes", () => {
  it("clears only those about the part that was saved", () => {
    const { warnings } = read(["Asha Verma", "sunny.days@example.com", "Skills", "SQL, Excel"]);
    expect(new Set(warnings.map(warningSection))).toEqual(new Set(["about", "experience"]));
    expect(warningsLeft(warnings, "skills")).toEqual(warnings);
    expect(warningsLeft(warnings, "about").map(warningSection)).toEqual(["experience"]);
    expect(warningsLeft(warnings, null)).toEqual(warnings);
  });
});
