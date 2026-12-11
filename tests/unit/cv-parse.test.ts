import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOCX_MIME, PDF_MIME, draftProfileFromText, extractCvText, sniffCvType, yearsFromRanges } from "@/lib/cv/parse";

const text = readFileSync("fixtures/synthetic-cv.txt", "utf8");
const now = new Date("2026-12-10");

describe("CV drafting", () => {
  it("drafts contact details, skills and facts from CV text", () => {
    const { data } = draftProfileFromText(text, now);
    expect(data.full_name).toBe("Asha Rao");
    expect(data.headline).toBe("Senior Product Manager");
    expect(data.email).toBe("asha.rao@example.com");
    expect(data.location).toBe("Bengaluru");
    expect(data.skills).toContain("SQL");
    expect(data.facts.map((f) => f.id)).toEqual(data.facts.map((_, i) => `F${i + 1}`));
    expect(data.facts.some((f) => f.kind === "experience" && f.text.includes("9 days to 4 days"))).toBe(true);
    expect(data.facts.some((f) => f.kind === "education" && f.text.startsWith("MBA"))).toBe(true);
  });

  it("adds up experience from date ranges without double counting overlaps", () => {
    expect(draftProfileFromText(text, now).data.years_experience).toBe(9.5);
    expect(yearsFromRanges("Jan 2020 - Dec 2021\nJun 2021 - Dec 2022", now)).toBe(3);
  });

  it("leaves unknowns empty and warns instead of guessing", () => {
    const { data, warnings } = draftProfileFromText("lorem ipsum dolor sit amet consectetur adipiscing elit sed do", now);
    expect(data.years_experience).toBeNull();
    expect(data.full_name).toBe("");
    expect(warnings.join(" ")).toMatch(/name/);
  });
});

describe("CV files", () => {
  it("sniffs real file types from bytes", () => {
    expect(sniffCvType(readFileSync("fixtures/synthetic-cv.pdf"))).toBe(PDF_MIME);
    expect(sniffCvType(readFileSync("fixtures/synthetic-cv.docx"))).toBe(DOCX_MIME);
    expect(sniffCvType(new TextEncoder().encode("MZ executable"))).toBeNull();
  });

  it("extracts text from PDF and DOCX", async () => {
    for (const [file, mime] of [["fixtures/synthetic-cv.pdf", PDF_MIME], ["fixtures/synthetic-cv.docx", DOCX_MIME]] as const) {
      const out = await extractCvText(new Uint8Array(readFileSync(file)), mime);
      expect(out.status).toBe("parsed");
      expect(out.text).toContain("Lumen Payments");
    }
  });

  it("reports corrupt files as failed, not as an empty profile", async () => {
    const out = await extractCvText(new TextEncoder().encode("%PDF-1.4 garbage"), PDF_MIME);
    expect(out.status).not.toBe("parsed");
  });
});

describe("Word file inspection (JH-11)", () => {
  it("accepts a plain .docx and rejects macros, embedded objects and non-Word archives", async () => {
    const { zipSync, strToU8 } = await import("fflate");
    const { inspectDocx } = await import("@/lib/cv/parse");
    expect(inspectDocx(new Uint8Array(readFileSync("fixtures/synthetic-cv.docx")))).toBeNull();
    const base = { "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8("<w:document/>") };
    expect(inspectDocx(zipSync({ ...base, "word/vbaProject.bin": strToU8("x") }))).toMatch(/macros/);
    expect(inspectDocx(zipSync({ ...base, "word/embeddings/oleObject1.bin": strToU8("x") }))).toMatch(/embedded/);
    expect(inspectDocx(zipSync({ "hello.txt": strToU8("hi") }))).toMatch(/not a Word/);
    expect(inspectDocx(new TextEncoder().encode("PK\u0003\u0004 broken"))).toMatch(/not a valid/);
  });
});
