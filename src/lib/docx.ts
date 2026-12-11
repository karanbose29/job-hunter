import "server-only";
import { Document, Packer, Paragraph, TextRun } from "docx";
import type { DocumentVersion } from "@/lib/services/documents";

export type Sender = { full_name: string; email: string; phone: string; location: string };

const FONT = "Calibri";

function provenance(doc: DocumentVersion) {
  const source = doc.origin === "external_ai"
    ? `the candidate's own AI app${doc.reported_provider ? ` (${doc.reported_provider}, as reported by the candidate)` : ""}`
    : "written by hand";
  return `Prepared in Job Hunter with ${source}; approved by the candidate.`;
}

function longDate(iso: string | null) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
}

/** Split text into paragraphs on blank lines; single line breaks stay as breaks inside a paragraph. */
function bodyParagraphs(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => new Paragraph({
      spacing: { after: 200 },
      children: block.split("\n").map((line, i) => new TextRun({ text: line, break: i > 0 ? 1 : 0 })),
    }));
}

function coverLetter(doc: DocumentVersion & { content: { text: string } }, jobTitle: string, company: string, sender: Sender) {
  const contact = [sender.email, sender.phone, sender.location].filter(Boolean).join("  ·  ");
  return [
    ...(sender.full_name ? [new Paragraph({ children: [new TextRun({ text: sender.full_name, bold: true, size: 32 })] })] : []),
    ...(contact ? [new Paragraph({ spacing: { after: 300 }, children: [new TextRun({ text: contact, color: "555555" })] })] : []),
    new Paragraph({ spacing: { after: 200 }, children: [new TextRun(longDate(doc.approved_at))] }),
    new Paragraph({ spacing: { after: 300 }, children: [new TextRun({ text: `Re: ${jobTitle}, ${company}`, bold: true })] }),
    ...bodyParagraphs(doc.content.text),
  ];
}

function cvWording(doc: DocumentVersion & { content: { items: { original: string; proposed: string }[]; accepted?: number[] } }, jobTitle: string, company: string) {
  const c = doc.content;
  const accepted = (c.accepted ?? []).filter((i) => c.items[i]);
  return [
    new Paragraph({ children: [new TextRun({ text: "CV wording changes", bold: true, size: 32 })] }),
    new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: `For ${jobTitle} at ${company}${doc.content.job ? "" : " (job as listed now; details when prepared were not recorded)"}`, color: "555555" })] }),
    new Paragraph({ spacing: { after: 300 }, children: [new TextRun("Copy these lines into your CV. Each one is based on facts you approved in Job Hunter.")] }),
    ...accepted.flatMap((i, n) => [
      new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: `${n + 1}.  `, bold: true }), new TextRun(c.items[i].proposed)] }),
      new Paragraph({
        spacing: { after: 240 }, indent: { left: 360 },
        children: [new TextRun({ text: c.items[i].original ? `Replaces: ${c.items[i].original}` : "New line", italics: true, color: "777777", size: 20 })],
      }),
    ]),
    ...(accepted.length === 0 ? [new Paragraph("No lines were accepted.")] : []),
    new Paragraph({ spacing: { before: 400 }, children: [new TextRun({ text: provenance(doc), size: 16, color: "999999" })] }),
  ];
}

/**
 * Render an approved document as a Word file. Provenance always goes in the file's properties;
 * the CV wording sheet (a working note for the candidate) also shows it as a last line.
 * The cover letter body is left clean because it is sent to employers.
 */
export async function renderDocumentDocx(doc: DocumentVersion, currentTitle: string, currentCompany: string, sender: Sender): Promise<Buffer> {
  // Use the job as it was when the document was prepared, so later edits to the job never change an approved file.
  const jobTitle = doc.content.job?.title ?? currentTitle;
  const company = doc.content.job?.company ?? currentCompany;
  const body = "text" in doc.content
    ? coverLetter(doc as DocumentVersion & { content: { text: string } }, jobTitle, company, sender)
    : cvWording(doc as DocumentVersion & { content: { items: { original: string; proposed: string }[]; accepted?: number[] } }, jobTitle, company);
  const title = `${doc.kind === "cover_letter" ? "Cover letter" : "CV wording changes"}: ${jobTitle}, ${company}`;
  const file = new Document({
    creator: sender.full_name || "Job Hunter",
    title,
    description: provenance(doc),
    styles: { default: { document: { run: { font: FONT, size: 22 } } } },
    sections: [{
      properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
      children: body,
    }],
  });
  return Packer.toBuffer(file);
}
