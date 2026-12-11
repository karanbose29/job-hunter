import { unzipSync } from "fflate";
import { emptyProfile, renumberFacts, type Fact, type ProfileData } from "@/lib/profile";

import { DOC_MIME, DOCX_MIME, ODT_MIME, PDF_MIME, RTF_MIME, TEXT_MIME, type CvMime } from "./formats";
export * from "./formats";

export type ExtractResult =
  | { status: "parsed"; text: string }
  | { status: "no_text"; text: "" }
  | { status: "failed"; text: ""; reason: string };

// Limits that bound how much work one upload can cause.
export const MAX_DOCX_ENTRIES = 1000;
export const MAX_DOCX_UNZIPPED_BYTES = 50 * 1024 * 1024;
export const MAX_PDF_PAGES = 30;
export const MAX_TEXT_CHARS = 200_000;
export const PARSE_TIMEOUT_MS = 15_000;

/**
 * Inspect a .docx archive without unpacking it: it must be a real Word document, small once
 * unpacked, and free of macros, ActiveX controls and embedded objects. Returns a reason to reject, or null.
 */
export function inspectDocx(bytes: Uint8Array): string | null {
  const names: string[] = [];
  let unzipped = 0;
  try {
    unzipSync(bytes, {
      filter: (f) => {
        names.push(f.name);
        unzipped += f.originalSize;
        return false; // only read the directory; never decompress here
      },
    });
  } catch {
    return "This file is not a valid Word document.";
  }
  if (names.length > MAX_DOCX_ENTRIES || unzipped > MAX_DOCX_UNZIPPED_BYTES) return "This Word file is too large once unpacked. Save a simpler copy and try again.";
  if (!names.includes("[Content_Types].xml") || !names.includes("word/document.xml")) return "This file is not a Word (.docx) document.";
  if (names.some((n) => /vbaProject|vbaData|activeX|\/embeddings\/|oleObject/i.test(n))) {
    return "This Word file contains macros or embedded objects. Save it as a plain .docx (or PDF) and try again.";
  }
  return null;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timed out")), ms))]);
}

/** Detect the format from the bytes themselves, never the declared type or file name. */
export function sniffCvType(bytes: Uint8Array): CvMime | null {
  const head = (n: number) => String.fromCharCode(...bytes.slice(0, n));
  if (bytes.length >= 5 && head(5) === "%PDF-") return PDF_MIME;
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    // A zip archive: Word .docx or OpenDocument .odt, told apart by what is inside.
    const names = zipNames(bytes);
    if (!names) return null;
    if (names.includes("word/document.xml")) return DOCX_MIME;
    if (names.includes("content.xml") && names.includes("mimetype")) return ODT_MIME;
    return null;
  }
  if (bytes.length >= 8 && OLE_MAGIC.every((b, i) => bytes[i] === b)) return DOC_MIME;
  if (bytes.length >= 5 && head(5) === "{\\rtf") return RTF_MIME;
  if (looksLikeText(bytes)) return TEXT_MIME;
  return null;
}

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function zipNames(bytes: Uint8Array): string[] | null {
  const names: string[] = [];
  try {
    unzipSync(bytes, { filter: (f) => { names.push(f.name); return false; } });
  } catch {
    return null;
  }
  return names;
}

/** Plain text: valid UTF-8, no NUL bytes, and nearly all printable. */
function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.includes(0)) return false;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  const control = text.match(/[\u0001-\u0008\u000e-\u001f\u007f]/g)?.length ?? 0;
  return control <= text.length / 200;
}

/**
 * Inspect an OpenDocument .odt archive without unpacking it: small once unpacked, and free of
 * macros (Basic/Scripts) and embedded objects. Returns a reason to reject, or null.
 */
export function inspectOdt(bytes: Uint8Array): string | null {
  const names: string[] = [];
  let unzipped = 0;
  try {
    unzipSync(bytes, { filter: (f) => { names.push(f.name); unzipped += f.originalSize; return false; } });
  } catch {
    return "This file is not a valid OpenDocument file.";
  }
  if (names.length > MAX_DOCX_ENTRIES || unzipped > MAX_DOCX_UNZIPPED_BYTES) return "This file is too large once unpacked. Save a simpler copy and try again.";
  if (!names.includes("content.xml")) return "This file is not an OpenDocument text (.odt) document.";
  if (names.some((n) => /^(Basic|Scripts)\/|^Object \d|\/Object \d/i.test(n))) {
    return "This file contains macros or embedded objects. Save it as a plain .odt, .docx or PDF and try again.";
  }
  return null;
}

/** Old Word (.doc) files keep macros in storages named "Macros" or "_VBA_PROJECT"; reject those. */
export function inspectDoc(bytes: Uint8Array): string | null {
  const utf16 = (s: string) => Array.from(s).flatMap((c) => [c.charCodeAt(0), 0]);
  const has = (needle: number[]) => {
    outer: for (let i = 0; i + needle.length <= bytes.length; i++) {
      for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
      return true;
    }
    return false;
  };
  if (has(utf16("_VBA_PROJECT")) || has(utf16("Macros"))) {
    return "This Word file contains macros. Save it as a plain .docx or PDF and try again.";
  }
  return null;
}

/** Safety check for a format before anything is stored. Returns a reason to reject, or null. */
export function inspectCv(bytes: Uint8Array, mime: CvMime): string | null {
  if (mime === DOCX_MIME) return inspectDocx(bytes);
  if (mime === ODT_MIME) return inspectOdt(bytes);
  if (mime === DOC_MIME) return inspectDoc(bytes);
  return null;
}

/** Text of an .odt: paragraphs and headings become lines; tabs, spaces and line breaks are kept. */
function odtText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === "content.xml" });
  const xml = new TextDecoder().decode(files["content.xml"]);
  const body = xml.replace(/^[\s\S]*?<office:body>/, "");
  return decodeXml(
    body
      .replace(/<text:s(?: text:c="(\d+)")?\s*\/>/g, (_, n) => " ".repeat(Math.min(Number(n ?? 1), 100)))
      .replace(/<text:tab\s*\/>/g, "\t")
      .replace(/<text:line-break\s*\/>/g, "\n")
      .replace(/<\/text:(p|h)>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

// RTF groups whose content is formatting or metadata, not document text.
const RTF_SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer", "headerl", "headerr", "footerl", "footerr", "listtable", "listoverridetable", "rsidtbl", "generator", "themedata", "colorschememapping", "datastore", "latentstyles", "xmlnstbl", "mmathPr", "fldinst"]);

/** Plain text of an RTF document. Embedded objects and pictures are skipped, never decoded. */
export function rtfText(rtf: string): string {
  let out = "";
  const stack: { skip: boolean; uc: number }[] = [];
  let skip = false;
  let uc = 1; // characters that follow a \u escape as its fallback
  let pendingSkip = 0;
  let i = 0;
  const emit = (t: string) => {
    if (skip) return;
    if (pendingSkip > 0) { const drop = Math.min(pendingSkip, t.length); pendingSkip -= drop; t = t.slice(drop); }
    out += t;
  };
  while (i < rtf.length) {
    const c = rtf[i];
    if (c === "{") { stack.push({ skip, uc }); i++; continue; }
    if (c === "}") { const top = stack.pop(); if (top) { skip = top.skip; uc = top.uc; } i++; continue; }
    if (c === "\\") {
      const next = rtf[i + 1];
      if (next === "\\" || next === "{" || next === "}") { emit(next); i += 2; continue; }
      if (next === "'") { emit(String.fromCharCode(parseInt(rtf.slice(i + 2, i + 4), 16))); i += 4; continue; }
      if (next === "*") { skip = true; i += 2; continue; }
      if (next === "~") { emit("\u00a0"); i += 2; continue; }
      if (next === "-" || next === "_") { i += 2; continue; }
      if (next === "\n" || next === "\r") { emit("\n"); i += 2; continue; }
      const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i + 1, i + 40));
      if (!m) { i += 2; continue; }
      const [all, word, num] = m;
      i += 1 + all.length;
      if (RTF_SKIP.has(word)) skip = true;
      else if (word === "par" || word === "line" || word === "row" || word === "sect" || word === "page") emit("\n");
      else if (word === "tab" || word === "cell") emit("\t");
      else if (word === "uc") uc = Number(num ?? 1);
      else if (word === "u") { let n = Number(num ?? 0); if (n < 0) n += 65536; emit(String.fromCharCode(n)); pendingSkip = uc; }
      else if (word === "bin") { i += Math.max(0, Number(num ?? 0)); }
      continue;
    }
    if (c === "\n" || c === "\r") { i++; continue; }
    emit(c);
    i++;
  }
  return out;
}

/** Extract plain text. Never runs macros or embedded content. Scanned PDFs return no_text. Work is bounded by the limits above. */
export async function extractCvText(bytes: Uint8Array, mime: string): Promise<ExtractResult> {
  try {
    let text = "";
    if (mime === PDF_MIME) {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await withTimeout(getDocumentProxy(new Uint8Array(bytes)), PARSE_TIMEOUT_MS);
      if (pdf.numPages > MAX_PDF_PAGES) return { status: "failed", text: "", reason: `More than ${MAX_PDF_PAGES} pages` };
      const out = await withTimeout(extractText(pdf, { mergePages: false }), PARSE_TIMEOUT_MS);
      text = (out.text as string[]).join("\n");
    } else if (mime === DOCX_MIME) {
      const problem = inspectDocx(bytes);
      if (problem) return { status: "failed", text: "", reason: problem };
      const mammoth = await import("mammoth");
      const out = await withTimeout(mammoth.extractRawText({ buffer: Buffer.from(bytes) }), PARSE_TIMEOUT_MS);
      text = out.value;
    } else if (mime === DOC_MIME) {
      const problem = inspectDoc(bytes);
      if (problem) return { status: "failed", text: "", reason: problem };
      const { default: WordExtractor } = await import("word-extractor");
      const doc = await withTimeout(new WordExtractor().extract(Buffer.from(bytes)), PARSE_TIMEOUT_MS);
      text = doc.getBody();
    } else if (mime === ODT_MIME) {
      const problem = inspectOdt(bytes);
      if (problem) return { status: "failed", text: "", reason: problem };
      text = odtText(bytes);
    } else if (mime === RTF_MIME) {
      text = rtfText(new TextDecoder("latin1").decode(bytes));
    } else if (mime === TEXT_MIME) {
      text = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
    } else {
      return { status: "failed", text: "", reason: "Unsupported file type" };
    }
    text = text.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").slice(0, MAX_TEXT_CHARS);
    if (text.replace(/\s+/g, "").length < 40) return { status: "no_text", text: "" };
    return { status: "parsed", text };
  } catch (e) {
    return { status: "failed", text: "", reason: e instanceof Error ? e.message : "Could not read file" };
  }
}

type Section = "header" | "summary" | "experience" | "education" | "skills" | "certifications" | "achievements" | "projects" | "other";

const HEADINGS: [Section, RegExp][] = [
  ["summary", /^(professional\s+)?(summary|profile|about( me)?|objective)$/i],
  ["experience", /^(professional\s+|work\s+)?(experience|employment( history)?|work history|career history)$/i],
  ["education", /^(education|academics?|academic qualifications?|qualifications)$/i],
  ["skills", /^(key\s+|core\s+|technical\s+)?(skills|competencies|expertise|skills (and|&) tools)$/i],
  ["certifications", /^(certifications?|licen[cs]es( (and|&) certifications)?|courses)$/i],
  ["achievements", /^(achievements|awards|honou?rs|awards (and|&) recognition)$/i],
  ["projects", /^(projects|key projects)$/i],
  ["other", /^(interests|hobbies|languages|references|personal details|volunteering)$/i],
];

const BULLET = /^\s*([•●▪◦‣\-–*·]|\d+[.)])\s+/;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /(\+?\d[\d\s().-]{8,}\d)/;
const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};
const CITIES = [
  "Bengaluru", "Bangalore", "Mumbai", "Delhi", "New Delhi", "Gurugram", "Gurgaon", "Noida", "Hyderabad",
  "Chennai", "Pune", "Kolkata", "Ahmedabad", "Jaipur", "Kochi", "Chandigarh", "Indore", "Remote",
];

function headingOf(line: string): Section | null {
  const clean = line.replace(/[:|]+$/, "").trim();
  if (clean.length === 0 || clean.length > 45) return null;
  for (const [section, re] of HEADINGS) if (re.test(clean)) return section;
  return null;
}

function monthIndex(token: string): number | null {
  const m = MONTHS[token.slice(0, 4).toLowerCase()] ?? MONTHS[token.slice(0, 3).toLowerCase()];
  return m ?? null;
}

const DATE = String.raw`(?:(?:[A-Za-z]{3,9}\.?\s+)?\d{4}|\d{1,2}\/\d{4})`;
const RANGE = new RegExp(String.raw`(${DATE})\s*(?:-|–|—|to)\s*(${DATE}|present|current|now|till date|date)`, "gi");

function toMonth(token: string, now: Date): number | null {
  const t = token.trim().toLowerCase();
  if (/^(present|current|now|till date|date)$/.test(t)) return now.getFullYear() * 12 + now.getMonth();
  let m = t.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return Number(m[2]) * 12 + (Number(m[1]) - 1);
  m = t.match(/^([a-z]{3,9})\.?\s+(\d{4})$/);
  if (m) {
    const idx = monthIndex(m[1]);
    return idx === null ? null : Number(m[2]) * 12 + idx;
  }
  m = t.match(/^(\d{4})$/);
  if (m) return Number(m[1]) * 12;
  return null;
}

/** Total years covered by date ranges (overlaps merged). null when no range is found. */
export function yearsFromRanges(text: string, now = new Date()): number | null {
  const spans: [number, number][] = [];
  for (const match of text.matchAll(RANGE)) {
    const a = toMonth(match[1], now);
    const b = toMonth(match[2], now);
    if (a === null || b === null || b < a) continue;
    if (a < 1950 * 12 || b > (now.getFullYear() + 1) * 12) continue;
    spans.push([a, b]);
  }
  if (spans.length === 0) return null;
  spans.sort((x, y) => x[0] - y[0]);
  let total = 0;
  let [s, e] = spans[0];
  for (const [a, b] of spans.slice(1)) {
    if (a <= e) e = Math.max(e, b);
    else {
      total += e - s;
      [s, e] = [a, b];
    }
  }
  total += e - s;
  return Math.round((total / 12) * 2) / 2;
}

export type DraftResult = { data: ProfileData; warnings: string[] };

/**
 * Build a draft profile from CV text with simple, explainable rules.
 * Everything is a draft the candidate must review; unknown fields stay empty.
 */
export function draftProfileFromText(text: string, now = new Date()): DraftResult {
  const warnings: string[] = [];
  const data = emptyProfile();
  const lines = text.split("\n").map((l) => l.replace(/\s+/g, " ").trim());

  const email = text.match(EMAIL)?.[0] ?? "";
  data.email = email;
  const phoneLine = lines.find((l) => PHONE.test(l) && !RANGE.test(l));
  RANGE.lastIndex = 0;
  data.phone = phoneLine?.match(PHONE)?.[1].trim() ?? "";

  // Group lines into sections.
  const sections: Record<Section, string[]> = {
    header: [], summary: [], experience: [], education: [], skills: [],
    certifications: [], achievements: [], projects: [], other: [],
  };
  let current: Section = "header";
  for (const line of lines) {
    if (!line) continue;
    const h = headingOf(line);
    if (h) {
      current = h;
      continue;
    }
    sections[current].push(line);
  }

  // Name and headline from the top of the document.
  const header = sections.header.filter((l) => !EMAIL.test(l) && !PHONE.test(l));
  const nameLine = header.find((l) => /^[A-Za-z][A-Za-z.'\-]*(\s+[A-Za-z][A-Za-z.'\-]*){1,3}$/.test(l));
  if (nameLine) data.full_name = nameLine;
  else warnings.push("Could not find your name. Please add it.");
  const afterName = nameLine ? header.slice(header.indexOf(nameLine) + 1) : header;
  const headline = afterName.find((l) => l.length >= 4 && l.length <= 120 && !CITIES.some((c) => l === c));
  if (headline) data.headline = headline;

  const topText = sections.header.join(" ");
  const city = CITIES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(topText));
  if (city) data.location = city;

  // Skills: split lists on common separators.
  const skills = new Set<string>();
  for (const l of sections.skills) {
    for (const part of l.replace(BULLET, "").split(/[,|;•·]|\s{2,}/)) {
      const s = part.replace(/^[A-Za-z &]+:\s*/, (p) => (p.length < 30 ? "" : p)).trim();
      if (s.length >= 2 && s.length <= 60) skills.add(s);
    }
  }
  data.skills = [...skills].slice(0, 100);
  if (data.skills.length === 0) warnings.push("No skills section found. Add your key skills.");

  // Facts: join wrapped bullet lines, keep each bullet or role line as one fact.
  const facts: Omit<Fact, "id">[] = [];
  const pushLines = (src: string[], kind: Fact["kind"]) => {
    let buf = "";
    const flush = () => {
      const t = buf.trim();
      if (t.length >= 3) facts.push({ kind, text: t.slice(0, 600) });
      buf = "";
    };
    for (const l of src) {
      if (BULLET.test(l)) {
        flush();
        buf = l.replace(BULLET, "");
      } else if (buf && /^[a-z(]/.test(l)) {
        buf += " " + l;
      } else {
        flush();
        buf = l;
      }
    }
    flush();
  };
  pushLines(sections.summary, "summary");
  pushLines(sections.experience, "experience");
  pushLines(sections.projects, "experience");
  pushLines(sections.achievements, "achievement");
  pushLines(sections.education, "education");
  pushLines(sections.certifications, "certification");
  data.facts = renumberFacts(facts.slice(0, 200));
  if (sections.experience.length === 0) warnings.push("No experience section found. Add your roles manually.");

  data.years_experience = yearsFromRanges(sections.experience.join("\n"), now);
  if (data.years_experience === null) {
    warnings.push("Could not work out your years of experience from dates. Leave it blank or enter it yourself.");
  } else {
    warnings.push(`Years of experience (${data.years_experience}) was added up from date ranges. Please check it.`);
  }
  return { data, warnings };
}
