import path from "node:path";
import { Worker } from "node:worker_threads";
import { unzipSync } from "fflate";
import { emptyProfile, renumberFacts, type Fact, type ProfileData } from "@/lib/profile";
import { isEducationLine, PROJECTS_HEADING } from "@/lib/profile-display";
import { MAX_SKILLS, NO_SKILL_RULES, skillsFoundInCv, withoutSuppressed, type SkillRules } from "@/lib/skills";

import { findName, type Who } from "./name";
import { CV_FORMATS, DOC_MIME, DOCX_MIME, ODT_MIME, PDF_MIME, RTF_MIME, TEXT_MIME, type CvMime } from "./formats";
export * from "./formats";

export type { ExtractResult } from "./extract-core.mjs";
import type { ExtractResult } from "./extract-core.mjs";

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

export { pdfPageText, rtfText } from "./extract-core.mjs";

/** Where the worker script lives at run time (traced into the deployment by next.config.ts). */
const WORKER_FILE = path.join(process.cwd(), "src/lib/cv/parse-worker.mjs");
export const PARSE_MAX_MEMORY_MB = 256;

/**
 * Extract text in a worker thread with a memory cap. On timeout the worker is terminated, which stops
 * its work (a plain Promise timeout would only stop waiting). The timer is always cleared.
 */
export async function extractCvText(bytes: Uint8Array, mime: string, timeoutMs = PARSE_TIMEOUT_MS): Promise<ExtractResult> {
  const ext = CV_FORMATS[mime as CvMime];
  if (!ext) return { status: "failed", text: "", reason: "Unsupported file type" };
  const worker = new Worker(/* turbopackIgnore: true */ WORKER_FILE, {
    workerData: { bytes, ext, limits: { maxPdfPages: MAX_PDF_PAGES, maxTextChars: MAX_TEXT_CHARS } },
    resourceLimits: { maxOldGenerationSizeMb: PARSE_MAX_MEMORY_MB, maxYoungGenerationSizeMb: 32 },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<ExtractResult>((resolve) => {
      timer = setTimeout(() => resolve({ status: "failed", text: "", reason: "timed out" }), timeoutMs);
      worker.once("message", (r: ExtractResult) => resolve(r));
      worker.once("error", (e: Error & { code?: string }) =>
        resolve({ status: "failed", text: "", reason: e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "used too much memory" : e.message }));
      worker.once("exit", (code) => resolve({ status: "failed", text: "", reason: `stopped (exit ${code})` }));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

type Section = "header" | "summary" | "experience" | "education" | "skills" | "certifications" | "achievements" | "projects" | "other";
export const RULE_SECTIONS = ["summary", "experience", "education", "skills", "certifications", "achievements", "projects", "other"] as const;
export type RuleSection = (typeof RULE_SECTIONS)[number];

/**
 * Rules an admin approved from learning signals (/admin, Learning): headings to place, by their
 * lower-case words, and skills to add or suppress. Read from the database on the server; with none,
 * the reader works exactly as its built-in rules say.
 */
export type ReaderRules = { headings: Record<string, RuleSection>; skills: SkillRules };
export const NO_RULES: ReaderRules = { headings: {}, skills: NO_SKILL_RULES };
const headingKey = (line: string) => line.replace(/[:|]+$/, "").trim().toLowerCase().replace(/\s+/g, " ");
const approvedHeading = (line: string, rules: ReaderRules): Section | null =>
  line.length <= 80 ? rules.headings[headingKey(line)] ?? null : null;

const HEADINGS: [Section, RegExp][] = [
  ["summary", /^(professional\s+)?(summary|profile|about( me)?|objective)$/i],
  ["experience", /^(professional\s+|work\s+)?(experience|employment( history)?|work history|career history)$/i],
  ["education", /^(education|academics?|academic qualifications?|qualifications)$/i],
  ["skills", /^(key\s+|core\s+|technical\s+)?(skills|competencies|expertise|skills (and|&) tools)$/i],
  ["certifications", /^(certifications?|licen[cs]es( (and|&) certifications)?|courses)$/i],
  ["achievements", /^(achievements|awards|honou?rs|awards (and|&) recognition)$/i],
  ["projects", /^((key|selected|major)\s+)?projects(\s+(and|&)\s+initiatives)?$/i],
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

/**
 * Headings built from known words: every word must be a naming word or a qualifier, with at least one
 * naming word, such as "Core Leadership Capabilities". A job title or company has a word outside these
 * lists, so it is never taken for a heading.
 */
const set = (words: string) => new Set(words.split(" "));
const JOINERS = set("and of the in my");
const WORDED: { section: Section; names: Set<string>; with: Set<string>; insideExperience: boolean }[] = [
  { section: "skills", insideExperience: true,
    names: set("skill skills skillset competency competencies competences capabilities expertise proficiency proficiencies strengths toolkit toolset tools technologies"),
    with: set("key core technical professional leadership functional digital soft hard primary relevant additional other management business industry domain top areas area set technology software it analytical computer personal interpersonal methodologies platforms systems frameworks languages programming") },
  { section: "experience", insideExperience: true,
    names: set("experience employment internship internships"),
    with: set("professional work relevant career industry leadership corporate additional previous prior other history details") },
  { section: "education", insideExperience: true,
    names: set("education educational academic academics"),
    with: set("qualification qualifications background credentials details record history training certification certifications certificates courses professional") },
  { section: "certifications", insideExperience: true,
    names: set("certification certifications certificates licenses licences"),
    with: set("professional training trainings courses technical additional relevant other") },
  // These also name parts of one job ("Key Achievements", "Overview"), so inside Experience only the plain headings above count.
  { section: "summary", insideExperience: false,
    names: set("summary profile objective overview snapshot synopsis statement"),
    with: set("executive professional career personal leadership business candidate about me") },
  { section: "achievements", insideExperience: false,
    names: set("achievements accomplishments impact highlights awards honors honours recognition wins"),
    with: set("key business career professional selected major notable leadership personal academic") },
  { section: "projects", insideExperience: false,
    names: set("projects"), with: set("key academic personal selected professional major notable relevant") },
  { section: "other", insideExperience: false,
    names: set("declaration interests hobbies languages references volunteering"),
    with: set("known personal additional other spoken information activities work") },
];

const isCaps = (l: string) => /[A-Z]/.test(l) && l === l.toUpperCase();

function headingOf(line: string, current: Section): Section | null {
  const clean = line.replace(/[:|]+$/, "").trim();
  if (clean.length === 0 || clean.length > 60 || BULLET.test(line)) return null;
  for (const [section, re] of HEADINGS) if (re.test(clean)) return section;
  if (/[\d|,;.:@]/.test(clean)) return null;
  const words = clean.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w && !JOINERS.has(w));
  if (words.length === 0) return null;
  return WORDED.find((h) => (h.insideExperience || current !== "experience")
    && words.some((w) => h.names.has(w)) && words.every((w) => h.names.has(w) || h.with.has(w)))?.section ?? null;
}

const HEADING_WORDS = [...new Set([...WORDED.flatMap((h) => [...h.names, ...h.with]), ...JOINERS])].sort((a, b) => b.length - a.length);

/** "WORKEXPERIENCE", a letter-spaced heading whose gap between words was lost, as "work experience"; else null. */
function splitHeading(line: string): string | null {
  const joined = line.replace(/[:|]+$/, "").toLowerCase();
  if (!/^[a-z&]{8,45}$/.test(joined)) return null;
  const dead = new Set<number>(); // places already found to lead nowhere, so no input is slow
  const from = (at: number): string[] | null => {
    if (at === joined.length) return [];
    if (dead.has(at)) return null;
    for (const w of joined[at] === "&" ? ["&"] : HEADING_WORDS) {
      if (!joined.startsWith(w, at)) continue;
      const rest = from(at + w.length);
      if (rest) return [w, ...rest];
    }
    dead.add(at);
    return null;
  };
  const words = from(0);
  return words && words.length > 1 && words.length <= 6 ? words.join(" ") : null;
}

const SKILL_HINT = /\b(technolog(y|ies|ical)|digital|technical|tools?|software|platforms?|systems?|it|methodolog(y|ies))\b/i;

/** A heading in capitals with no known naming word, such as "TECHNOLOGY & DIGITAL OPERATIONS", counts as skills only when a skill list follows it. */
function headsSkillList(line: string, next: string | undefined): boolean {
  if (!next || !isCaps(line) || line.length > 60 || /[\d|,;.:@]/.test(line) || !SKILL_HINT.test(line)) return false;
  if (HAS_RANGE.test(next) || next.endsWith(".") || inCity(next)) return false;
  const labelled = /^[A-Za-z][A-Za-z &/]{1,28}:\s/.test(next);
  const items = next.replace(/^[^:]{1,30}:\s/, "").split(/[,|;•·]/).map((x) => x.trim()).filter(Boolean);
  return items.every((x) => x.length <= 40) && items.length >= (labelled ? 2 : 4);
}

const ROLE_PART = /\b(responsibilit|role|duties|deliverables|clients?|projects?|achievements|highlights|impact|limited|ltd|pvt|inc|llp|corp|corporation|company|technologies|solutions|services|group|bank|university|college|institute|school|manager|engineer|analyst|lead|leader|head|director|officer|executive|consultant|developer|designer|specialist|associate|intern|coordinator|founder|partner|president)/i;

/** A line set like a section heading (in capitals, on its own) that we cannot place. Company names and job titles, which have dates nearby, are left alone. */
function looksLikeHeading(line: string, following: string[]): boolean {
  return isCaps(line) && line.length >= 5 && line.length <= 45 && !BULLET.test(line) && !/[\d|,;.:@()]/.test(line)
    && line.split(" ").length <= 5 && !ROLE_PART.test(line) && !inCity(line)
    && following.length > 0 && !following.slice(0, 3).some((l) => HAS_RANGE.test(l));
}

const TITLE_WORD = /^(\p{Lu}[\p{L}&/-]*|and|of|the|in|my|&)$/u;

/**
 * Lines set like a section heading (in capitals, or 1 to 4 words in Title Case) that no rule here
 * places, such as "Areas of Expertise": short labels for review, so the rules can learn them. Lines
 * naming anything in `skip` (the candidate's name, employers, job titles) are left out. At most 10.
 */
export function unplacedHeadings(text: string, skip: string[], rules: ReaderRules = NO_RULES): string[] {
  const lines = cleanText(text).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const avoid = skip.map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 3);
  const out = new Map<string, string>();
  lines.forEach((line, i) => {
    const clean = line.replace(/:$/, "").trim();
    const words = clean.split(" ");
    const titled = words.length <= 4 && words.every((w) => TITLE_WORD.test(w)) && clean.length >= 4 && clean.length <= 45;
    if (!(looksLikeHeading(clean, lines.slice(i + 1)) || (titled && i + 1 < lines.length && !/[\d|,;.@()]/.test(clean) && !ROLE_PART.test(clean) && !inCity(clean)))) return;
    if (headingOf(clean, "header") || headingOf(clean, "other") || approvedHeading(clean, rules)) return;
    const low = clean.toLowerCase();
    if (avoid.some((a) => low.includes(a) || a.includes(low))) return;
    if (!out.has(low)) out.set(low, clean);
  });
  return [...out.values()].slice(0, 10);
}

function monthIndex(token: string): number | null {
  const m = MONTHS[token.slice(0, 4).toLowerCase()] ?? MONTHS[token.slice(0, 3).toLowerCase()];
  return m ?? null;
}

const DATE = String.raw`(?:(?:[A-Za-z]{3,9}\.?\s+)?\d{4}|\d{1,2}\/\d{4})`;
const RANGE = new RegExp(String.raw`(${DATE})\s*(?:-|–|—|to)\s*(${DATE}|present|current|now|till date|date)`, "gi");
/** The same without the "g" flag, so it can be tested without keeping a position. */
const HAS_RANGE = new RegExp(RANGE.source, "i");
const inCity = (l: string) => CITIES.some((c) => new RegExp(`\\b${c}\\b`, "i").test(l));

/** A line that stops mid-phrase, so the next one carries on from it whatever it starts with. */
const UNFINISHED = /(?:[,&/]|\b(?:and|or|of|the|with|to|for|in|by|a|an|from|on|using|including|through))$/i;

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

/**
 * Put back together a skill list that ran over the end of the line, where the last skill may be cut
 * in two ("Change / Management"). Only lines that stop mid-phrase or reach the page's right edge are
 * joined, and never to a line that starts its own list ("Tools: …").
 */
function joinWrappedLists(lines: string[], widest: number): string[] {
  const out: string[] = [];
  let last = "";
  for (const l of lines) {
    const sep = last.includes("|") ? "|" : last.includes(",") ? "," : null;
    const reachesEdge = last.length >= 70 && last.length >= widest * 0.8;
    const carriesOn = out.length > 0 && !BULLET.test(l) && !/^[A-Za-z][A-Za-z &/]{1,28}:\s/.test(l)
      && (UNFINISHED.test(last) || (sep !== null && reachesEdge && !/[|,;.]$/.test(last) && !/^[|,;]/.test(l)));
    if (carriesOn) out[out.length - 1] += " " + l;
    else out.push(l);
    last = l;
  }
  return out;
}

const FACT_MAX = 600;
/** A long paragraph as pieces that each fit one fact, cut where a sentence ends so nothing is lost. */
function inPieces(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > FACT_MAX) {
    const part = rest.slice(0, FACT_MAX + 1);
    const ends = [...part.matchAll(/[.!?](?=\s+[A-Z])/g)].map((m) => m.index + 1);
    const at = ends.at(-1) ?? (part.lastIndexOf(" ") > 0 ? part.lastIndexOf(" ") : FACT_MAX);
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  return rest ? [...out, rest] : out;
}

/** The total the CV itself gives near the top ("9.8 years of experience"), or null. */
function yearsStated(text: string): number | null {
  const m = /\b(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)\b(?=[^.\n]{0,60}\bexperience\b)/i.exec(text);
  return m ? Number(m[1]) : null;
}

/**
 * Word's page, column and section breaks become line breaks, and its table cell marks (\x07) tabs;
 * other control characters (field marks such as \x0E) are dropped.
 */
export function cleanText(text: string): string {
  return text.replace(/[\v\f]/g, "\n").replace(/\x07/g, "\t").replace(/[\x00-\x08\x0E-\x1F\x7F]/g, "");
}

/**
 * One line with its spacing tidied. Tabs between words, which is how table cells and tab-aligned
 * columns arrive ("Analyst<tab>Coral Freight<tab>Feb 2021 - Present"), become commas, so the cells
 * read as one role line. After a bullet or a mark such as ":" or "|" a tab is only a space.
 */
export function tidyLine(line: string): string {
  return line.trim()
    .replace(/^([•●▪◦‣\-–*·]|\d+[.)])\t+/, "$1 ")
    .replace(/[ \t]*\|[ \t]*/g, " | ")
    .replace(/([:;,.|])[ \t]*\t[\t ]*/g, "$1 ")
    .replace(/[ \t]*\t[\t |]*/g, ", ")
    .replace(/\s+/g, " ");
}

/**
 * Letters set apart for looks ("W O R K   E X P E R I E N C E", "9 1 - 9 0 0 …") put back into words.
 * Designed CVs space out names, headings and phone numbers this way. Two or more spaces, or a tab,
 * mark the gap between words. Lines that are not mostly single characters are left as they are.
 */
export function unspace(line: string): string {
  return line.replace(/[^\t|]+/g, (part) => {
    const chars = part.trim().split(/\s+/);
    const single = chars.filter((c) => [...c].length === 1);
    if (single.filter((c) => /[\p{L}\p{N}]/u.test(c)).length < 4 || single.length < chars.length * 0.7) return part;
    return part.trim().split(/\s{2,}/).map((w) => w.replace(/\s/g, "")).join(" ");
  });
}

/** CV text as lines, cleaned and with letter-spaced text put back into words; empty lines left out. */
export const cvLines = (text: string) => cleanText(text).split("\n").map((l) => tidyLine(unspace(l))).filter(Boolean);

/** Lines as entries that each fit one fact: bullet marks off, and a line that carries on from the one above joined to it. */
export function joinWrapped(src: string[]): string[] {
  const out: string[] = [];
  let buf = "";
  const flush = () => {
    const t = buf.trim();
    if (t.length >= 3) out.push(...inPieces(t));
    buf = "";
  };
  for (const l of src) {
    if (BULLET.test(l)) {
      flush();
      buf = l.replace(BULLET, "");
    } else if (buf && (/^[a-z(]/.test(l) || (UNFINISHED.test(buf) && !HAS_RANGE.test(l)))) {
      buf += " " + l;
    } else {
      flush();
      buf = l;
    }
  }
  flush();
  return out;
}

export type DraftResult = { data: ProfileData; warnings: string[] };

/**
 * Build a draft profile from CV text with simple, explainable rules.
 * Everything is a draft the candidate must review; unknown fields stay empty.
 */
export function draftProfileFromText(text: string, now = new Date(), rules: ReaderRules = NO_RULES, who: Who = {}): DraftResult {
  const warnings: string[] = [];
  const data = emptyProfile();
  const lines = cleanText(text).split("\n").map((l) => tidyLine(unspace(l)));

  const email = lines.join("\n").match(EMAIL)?.[0] ?? "";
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
  let cameFrom: Section = "header";
  const unplaced: string[] = [];
  let contactSeen = false;
  const full = lines.filter(Boolean);
  full.forEach((line, i) => {
    const split = splitHeading(line);
    const h = headingOf(line, current) ?? (split ? headingOf(split, current) : null) ?? approvedHeading(line, rules) ?? (current !== "header" || contactSeen ? (headsSkillList(line, full[i + 1]) ? "skills" : null) : null);
    if (h) {
      cameFrom = current;
      current = h;
      return;
    }
    // "Tools & Technologies" may sit inside one job: dates after it mean the next job has started.
    if (current === "skills" && cameFrom === "experience" && HAS_RANGE.test(line)) {
      const employer = sections.skills.at(-1);
      if (employer && i > 0 && full[i - 1] === employer && !BULLET.test(employer) && !/[|;:]/.test(employer) && employer.split(",").length <= 2) sections.experience.push(sections.skills.pop()!);
      current = "experience";
    }
    if (current === "header" && contactSeen && looksLikeHeading(line, full.slice(i + 1))) {
      // Kept for the candidate to check rather than dropped with the contact lines.
      unplaced.push(line);
      current = "summary";
      return;
    }
    if (current === "experience" && looksLikeHeading(line, full.slice(i + 1))) unplaced.push(line);
    if (EMAIL.test(line) || PHONE.test(line)) contactSeen = true;
    sections[current].push(line);
  });
  const found = findName({ header: sections.header.filter((l) => !EMAIL.test(l) && !PHONE.test(l)), lines: full, email, who, dated: (l) => HAS_RANGE.test(l) });

  // A CV with no headings at all, often a senior one, leaves everything at the top. From the first
  // date range after the contact lines, the lines are its jobs; any lines before that are its summary,
  // and a line naming a degree with a year is its education.
  if (sections.experience.length === 0) {
    // A date range such as "2014 - 2019" also reads as a phone number, so contact lines are looked for above the first one.
    const start = sections.header.findIndex((l) => HAS_RANGE.test(l) && !EMAIL.test(l));
    const contact = sections.header.slice(0, Math.max(start, 0)).findLastIndex((l) => EMAIL.test(l) || PHONE.test(l));
    if (start > 0 && contact >= 0) {
      const moved = sections.header.splice(contact + 1);
      sections.summary.push(...moved.slice(0, start - contact - 1));
      for (const l of moved.slice(start - contact - 1)) (!BULLET.test(l) && isEducationLine(l) ? sections.education : sections.experience).push(l);
    } else if (start >= 0 && contact < 0) {
      // The contact lines are elsewhere, such as in a side column. A line just above the dates that is not the name is the job's employer or title.
      const above = sections.header[start - 1];
      const from = above && above !== found.line && !BULLET.test(above) && above.length <= 80 && start - 1 > sections.header.indexOf(found.line ?? "") ? start - 1 : start;
      const moved = sections.header.splice(from);
      const contacts = moved.filter((l) => EMAIL.test(l) || (PHONE.test(l) && !HAS_RANGE.test(l)));
      sections.header.push(...contacts);
      for (const l of moved) if (!contacts.includes(l)) (!BULLET.test(l) && isEducationLine(l) ? sections.education : sections.experience).push(l);
    }
  }
  for (const u of unplaced.slice(0, 3)) warnings.push(`We did not recognise the heading "${u}". Check where the lines under it went.`);

  // Name and headline from the top of the document.
  const header = sections.header.filter((l) => !EMAIL.test(l) && !PHONE.test(l));
  data.full_name = found.name;
  if (!found.name) warnings.push("Could not find your name. Please add it.");
  else if (!found.line) warnings.push(`We could not find your name in this CV, so we used the name on your account, ${found.name}. Check your name.`);
  else if (!found.sure && email) warnings.push(`We read your name as ${found.name}. Check your name.`);
  const at = found.line ? header.indexOf(found.line) : -1;
  // A headline is what the person does: any dates on it belong to a job.
  const headline = header.slice(at + 1).map((l) => l.replace(RANGE, "").replace(/\(\s*\)/g, "").replace(/[\s,|–—-]+$/, "").trim())
    .find((l) => l.length >= 4 && l.length <= 120 && !CITIES.some((c) => l === c));
  if (headline) data.headline = headline;

  const topText = sections.header.join(" ");
  const city = CITIES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(topText));
  if (city) data.location = city;

  // Skills: split lists on common separators.
  const skills = new Set<string>();
  const widest = Math.max(0, ...full.map((l) => l.length));
  for (const l of joinWrappedLists(sections.skills, widest)) {
    for (const part of l.replace(BULLET, "").split(/[,|;•·]|\s{2,}/)) {
      const s = part.replace(/^[A-Za-z &]+:\s*/, (p) => (p.length < 30 ? "" : p)).trim();
      if (s.length >= 2 && s.length <= 60) skills.add(s);
    }
  }
  data.skills = withoutSuppressed([...skills], rules.skills).slice(0, MAX_SKILLS);
  // Many CVs, often senior ones, have no skills section. The skills their lines name are taken instead, for the candidate to check.
  if (data.skills.length === 0) {
    data.skills = skillsFoundInCv(lines.join("\n"), rules.skills).slice(0, MAX_SKILLS);
    warnings.push(data.skills.length ? `Your CV has no skills section, so we added ${data.skills.length === 1 ? "the skill" : `the ${data.skills.length} skills`} its lines mention. Remove any that do not fit, and add your other key skills.` : "No skills section found. Add your key skills.");
  }

  // Facts: join wrapped bullet lines, keep each bullet or role line as one fact.
  const facts: Omit<Fact, "id">[] = [];
  const pushLines = (src: string[], kind: Fact["kind"]) => { for (const text of joinWrapped(src)) facts.push({ kind, text }); };
  pushLines(sections.summary, "summary");
  pushLines(sections.experience, "experience");
  pushLines(sections.achievements, "achievement");
  // Last, and under a heading of their own: without one they would read as work done in the last job listed.
  if (sections.projects.length) facts.push({ kind: "experience", text: PROJECTS_HEADING });
  pushLines(sections.projects, "experience");
  pushLines(sections.education, "education");
  pushLines(sections.certifications, "certification");
  data.facts = renumberFacts(facts.slice(0, 200));
  if (sections.experience.length === 0) warnings.push("No experience section found. Add your roles manually.");

  const summed = yearsFromRanges(sections.experience.join("\n"), now);
  const stated = yearsStated([...sections.header, ...sections.summary].join("\n"));
  // The CV's own figure, when its dates bear it out.
  const agrees = stated !== null && summed !== null && Math.abs(stated - summed) <= 1;
  data.years_experience = agrees ? stated : summed;
  if (data.years_experience === null) {
    warnings.push("Could not work out your years of experience from dates. Leave it blank or enter it yourself.");
  } else if (agrees) {
    // Nothing to check: the CV says it and its dates agree.
  } else if (stated !== null) {
    warnings.push(`Your CV says ${stated} years of experience, but its dates add up to ${summed}. Please check it.`);
  } else {
    warnings.push(`Years of experience (${data.years_experience}) was added up from date ranges. Please check it.`);
  }
  return { data, warnings };
}
