import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { renderDocumentDocx } from "@/lib/docx";
import type { DocumentVersion } from "@/lib/services/documents";

const sender = { full_name: "Asha Rao", email: "asha.rao@example.com", phone: "+91 90000 00000", location: "Bengaluru" };
const base = {
  id: "d1", job_id: "j1", profile_version_id: "p1", origin: "external_ai" as const, reported_provider: "ChatGPT",
  status: "approved" as const, usage_label: "prepared" as const, created_at: "2026-12-10T10:00:00Z", approved_at: "2026-12-10T10:00:00Z", handoff_request_id: null,
};

async function unpack(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const text = (name: string) => zip.file(name)!.async("string");
  const body = await text("word/document.xml");
  return { body, plain: body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), core: await text("docProps/core.xml") };
}

describe("Word export", () => {
  it("renders a cover letter with the sender's details, date, subject and paragraphs, and no provenance in the body", async () => {
    const doc: DocumentVersion = {
      ...base, kind: "cover_letter",
      content: { text: "Dear Hiring Team,\n\nI led the payments dashboard rebuild & cut errors.\nIt shipped in Q2.\n\nRegards,\nAsha", fact_ids: ["F1"], checks: [] },
    };
    const buf = await renderDocumentDocx(doc, "Product Manager", "Acme Pay", sender);
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    const { body, plain, core } = await unpack(buf);
    for (const s of ["Asha Rao", "asha.rao@example.com", "10 December 2026", "Re: Product Manager, Acme Pay", "Dear Hiring Team,"]) expect(plain).toContain(s);
    expect(body).toContain("cut errors.");
    expect(body).toContain("&amp;"); // special characters are escaped, not dropped
    expect(body).toContain("<w:br/>"); // a single line break stays a break inside the paragraph
    expect(plain).not.toContain("ChatGPT");
    expect(core).toContain("ChatGPT, as reported by the candidate");
    expect(core).toContain("Cover letter: Product Manager, Acme Pay");
  });

  it("leaves out contact lines the profile does not have", async () => {
    const doc: DocumentVersion = { ...base, kind: "cover_letter", content: { text: "Hello", fact_ids: [], checks: [] } };
    const { plain } = await unpack(await renderDocumentDocx(doc, "PM", "Acme", { full_name: "", email: "", phone: "", location: "" }));
    expect(plain).not.toContain("·");
    expect(plain).toContain("Re: PM, Acme");
  });

  it("lists only the accepted CV lines, with what each replaces, and shows provenance", async () => {
    const doc: DocumentVersion = {
      ...base, kind: "cv_wording",
      content: {
        items: [
          { original: "Ran reports", proposed: "Built weekly SQL reports for 3 teams", fact_ids: ["F2"], reason: "", checks: [] },
          { original: "", proposed: "Rejected line", fact_ids: [], reason: "", checks: [] },
          { original: "", proposed: "Led onboarding redesign", fact_ids: ["F3"], reason: "", checks: [] },
        ],
        accepted: [0, 2],
      },
    };
    const { plain } = await unpack(await renderDocumentDocx(doc, "Data Analyst", "Example Labs", sender));
    expect(plain).toContain("1. Built weekly SQL reports for 3 teams");
    expect(plain).toContain("Replaces: Ran reports");
    expect(plain).toContain("2. Led onboarding redesign");
    expect(plain).toContain("New line");
    expect(plain).not.toContain("Rejected line");
    expect(plain).toContain("approved by the candidate");
  });
});
