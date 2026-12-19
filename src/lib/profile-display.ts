import type { Fact } from "@/lib/profile";

/**
 * Display-only helpers for the profile page. They group the flat fact list the way a CV reads
 * (each role with its lines) without changing what is stored: fact ids and order stay as they are.
 */

/** A month before the year: "Mar 2020", "March 2020" or "03/2020". */
const MONTH = "(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s*|(?<!\\d)(?:0?[1-9]|1[0-2])\\/)";
const YEAR = "(?:19|20)\\d{2}";
const RANGE = new RegExp(`(?:${MONTH})?${YEAR}\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH})?${YEAR}|present|now|current)`, "i");

export type Section = "experience" | "education" | "summary" | "skills";

export function sectionOf(kind: Fact["kind"]): Section {
  if (kind === "experience" || kind === "achievement") return "experience";
  if (kind === "education" || kind === "certification") return "education";
  if (kind === "summary") return "summary";
  return "skills";
}

/** A role line reads like "Title, Employer, City, Jan 2021 - Present": a date range and at least two commas. */
export function isRoleLine(text: string): boolean {
  return RANGE.test(text) && (text.match(/,/g) ?? []).length >= 2;
}

/** Splits a role line into title, the rest (employer and place) and dates written as "Jan 2021 to now". */
export function splitRoleLine(text: string): { title: string; where: string; dates: string } {
  const m = text.match(RANGE);
  if (!m || m.index === undefined) return { title: text, where: "", dates: "" };
  const parts = text.slice(0, m.index).replace(/[,\s]+$/, "").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    title: parts[0] ?? text,
    where: parts.slice(1).join(", "),
    dates: m[0].replace(/\s*(?:-|–|—)\s*/, " to ").replace(/present|current/i, "now"),
  };
}

export type Role = { title: string; where: string; dates: string };
export type RoleGroup<F extends Pick<Fact, "kind" | "text">> = { head: F[]; role: Role | null; lines: F[] };

const DATES_ONLY = new RegExp(`^\\s*(?:${MONTH})?${YEAR}(?:\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH})?${YEAR}|present|now|current))?\\s*$`, "i");
export const isDatesLine = (t: string) => DATES_ONLY.test(t);
const fmtDates = (d: string) => d.replace(/\s*(?:-|–|—)\s*/, " to ").replace(/present|current/i, "now");
const tidy = (t: string) => t.replace(/^[\s,|]+|[\s,|–—-]+$/g, "");
const pipeless = (t: string) => t.split("|").map((x) => x.trim()).filter(Boolean).join(", ");
// A line that could be part of a role heading: short, and not a sentence.
const COMPANY_END = /\b(?:inc|ltd|llc|llp|pvt|corp|co|plc)\.\s*$/i;
const heady = (t: string) => t.trim().length > 0 && t.length <= 90 && (!/[.;:]\s*$/.test(t) || COMPANY_END.test(t));

/** The line the CV reader puts above projects, so they do not read as part of the last job. */
export const PROJECTS_HEADING = "Key projects";

const JOB_WORD = /\b(?:manager|engineer|analyst|lead|leader|head|director|officer|executive|consultant|developer|designer|specialist|associate|intern|trainee|coordinator|administrator|assistant|supervisor|accountant|teacher|architect|scientist|recruiter|representative|founder|partner|president|generalist|advisor|adviser|technician|nurse|editor|writer|producer|buyer|planner|controller|auditor)\b/i;
/** Opens like a line of work ("Managed a team"), not a name or title. */
const WORK_LINE = /^(?:[A-Za-z]+ed|led|ran|built|wrote|grew|won|drove|made|set up)\b/i;
const shortName = (t: string) => heady(t) && t.length <= 70 && t.trim().split(/\s+/).length <= 9 && !t.includes(":") && !WORK_LINE.test(t.trim());

/** Turns the line or lines of one role heading into title, employer and place, and dates. */
export function describeRole(texts: string[]): Role {
  if (texts.length === 1 && !texts[0].includes("|") && isRoleLine(texts[0])) return splitRoleLine(texts[0]);
  let title = "", where = "", dates = "";
  for (const t of texts) {
    const m = t.match(RANGE);
    if (m && m.index !== undefined && !dates) dates = fmtDates(m[0]);
    const rest = tidy(m && m.index !== undefined ? t.slice(0, m.index) + " " + t.slice(m.index + m[0].length) : t).replace(/\s{2,}/g, " ");
    if (!rest) continue;
    if (rest.includes("|") && !where) where = rest;
    else if (!title) title = rest;
    else where = where ? `${where}, ${rest}` : rest;
  }
  // "Employer dates" then "Title": the job word says which line is the title.
  if (texts.length === 2 && title && where && !where.includes("|") && !JOB_WORD.test(title) && JOB_WORD.test(where)) [title, where] = [where, title];
  if (!title && where.includes("|")) {
    const [first, ...others] = where.split("|").map((x) => x.trim()).filter(Boolean);
    title = first;
    where = others.join(" | ");
  }
  return { title, where: pipeless(where), dates };
}

/**
 * Finds role headings in the experience lines. A heading carries a date range and is written one of these ways:
 * - "Title, Employer, City, Jan 2021 - Present" on one line;
 * - "Title" then "Employer | City Jan 2021 - Present";
 * - "Title" then "Employer | City" then "Jan 2021 - Present";
 * - "Title Jan 2021 - Present" then "Employer | City";
 * - "Title Jan 2021 - Present" then "Employer", or the employer first, when one line names a job;
 * - "Title" then "Employer | City", then one line about the employer, then the dates.
 * Projects have a heading of their own, with no dates.
 * Returns the lines of each heading, in order. A line about the employer inside one is not part of it.
 */
function findHeads(texts: string[]): number[][] {
  const heads: number[][] = [];
  let floor = 0; // lines before this belong to an earlier heading
  const free = (j: number) => j >= floor && j < texts.length && heady(texts[j]) && !RANGE.test(texts[j]);
  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    const m = t.match(RANGE);
    if (t === PROJECTS_HEADING) {
      heads.push([i]);
      floor = i + 1;
      continue;
    }
    if (!m || m.index === undefined || t.length > 120) continue;
    const rest = tidy(t.slice(0, m.index) + " " + t.slice(m.index + m[0].length));
    let head: number[] | null = null;
    if (!t.includes("|") && isRoleLine(t)) head = [i];
    else if (!rest) {
      // Dates on their own line: the heading is the line or two above.
      const about = i - 1 >= floor && !texts[i - 1].includes("|") && (!heady(texts[i - 1]) || texts[i - 1].trim().split(/\s+/).length > 6);
      if (free(i - 1) && texts[i - 1].includes("|")) head = free(i - 2) && !texts[i - 2].includes("|") ? [i - 2, i - 1, i] : [i - 1, i];
      else if (about && free(i - 2) && texts[i - 2].includes("|")) head = free(i - 3) && !texts[i - 3].includes("|") ? [i - 3, i - 2, i] : [i - 2, i];
      else if (free(i - 1)) head = [i - 1, i];
    } else if (rest.includes("|")) {
      // "Employer | City dates": the title is usually the line above.
      head = free(i - 1) && !texts[i - 1].includes("|") ? [i - 1, i] : [i];
    } else if (free(i + 1) && texts[i + 1].includes("|") && heady(rest)) {
      // "Title dates" followed by "Employer | City".
      head = [i, i + 1];
    } else if (free(i + 1) && heady(rest) && shortName(rest.replace(/\s*\([^)]*\)/g, "")) && shortName(texts[i + 1]) && JOB_WORD.test(rest) !== JOB_WORD.test(texts[i + 1])) {
      // "Title dates" followed by "Employer", or the other way round.
      head = [i, i + 1];
    }
    if (head) {
      heads.push(head);
      floor = head[head.length - 1] + 1;
      i = head[head.length - 1];
    }
  }
  return heads;
}

/** Experience facts in order, grouped under role headings. Lines before the first heading form a group with no heading. */
export function groupExperience<F extends Pick<Fact, "kind" | "text">>(facts: F[]): RoleGroup<F>[] {
  const xs = facts.filter((f) => sectionOf(f.kind) === "experience");
  const heads = findHeads(xs.map((f) => f.text));
  const headOf = new Map(heads.flatMap((h, n) => h.map((i) => [i, n] as const)));
  const out: RoleGroup<F>[] = [];
  for (let i = 0; i < xs.length; i++) {
    const n = headOf.get(i);
    if (n !== undefined && heads[n][0] === i) out.push({ head: [xs[i]], role: null, lines: [] });
    else if (n !== undefined) out[out.length - 1].head.push(xs[i]);
    else {
      if (out.length === 0) out.push({ head: [], role: null, lines: [] });
      out[out.length - 1].lines.push(xs[i]);
    }
  }
  for (const g of out) if (g.head.length) g.role = describeRole(g.head.map((f) => f.text));
  return out;
}

export type EducationItem = { text: string; sub: string; dates: string };

const INSTITUTION = /\b(?:university|universit[eé]|school|college|institute|institution|academy|polytechnic|iim|iit|nit|bits|ntu|nus|lse|insead|essec|hec)\b/i;
const QUALIFICATION = /\b(?:master|masters|bachelor|bachelors|mba|msc|m\.?sc|bsc|b\.?sc|ba|ma|b\.?e|b\.?tech|m\.?tech|bcom|b\.?com|mcom|phd|ph\.?d|doctorate|diploma|certificate|certification|pgdm|pgdbm|llb|llm|ca|cfa|cpa|acca|frm|degree|hsc|ssc|class (?:x|xii)|12th|10th)\b/i;
const isInstitution = (t: string) => INSTITUTION.test(t) && !QUALIFICATION.test(t);
/** A line naming a degree or a college with a year and no date range, such as "MBA, Synthetic School of Management, 2008". */
export const isEducationLine = (t: string) =>
  t.length <= 120 && !RANGE.test(t) && /\b(?:19|20)\d{2}\b/.test(t) && (INSTITUTION.test(t) || QUALIFICATION.test(t));
const PAREN_DATES = new RegExp(`\\s*\\(\\s*((?:${MONTH})?${YEAR}(?:\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH})?${YEAR}|present|now|current))?)\\s*\\)\\s*$`, "i");

/** An entry's own dates, at its end or in brackets there: "B.E, Production (2006 - 2010)". */
function ownDates(t: string): { text: string; dates: string } {
  const p = t.match(PAREN_DATES);
  if (p && p.index !== undefined && p.index > 0) return { text: t.slice(0, p.index).replace(/[,\s]+$/, ""), dates: fmtDates(p[1]) };
  const s = splitTrailingDates(t);
  return { text: s.text, dates: s.dates ? fmtDates(s.dates) : "" };
}

/**
 * Education lines as entries. CVs often put the school and the degree on separate lines, with the
 * dates beside them, on a line of their own, or all together at the end. A school's line is paired
 * with the degree line after it. An entry's own dates stay with it; dates on lines of their own go,
 * in order, to the entries that have none.
 */
export function groupEducation(texts: string[]): EducationItem[] {
  const dateLines = texts.filter((t) => DATES_ONLY.test(t)).map((t) => fmtDates(t.trim()));
  const rest = texts.filter((t) => !DATES_ONLY.test(t));
  const out: EducationItem[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = ownDates(rest[i]);
    const next = rest[i + 1];
    // A school without its own dates, then a line that is not another school: one entry.
    if (!a.dates && isInstitution(a.text) && next !== undefined && !isInstitution(next)) {
      const b = ownDates(next);
      out.push({ text: a.text, sub: b.text, dates: b.dates });
      i++;
    } else out.push({ text: a.text, sub: "", dates: a.dates });
  }
  let d = 0;
  for (const e of out) if (!e.dates && d < dateLines.length) e.dates = dateLines[d++];
  // Dates left over have no entry to go with: show them rather than drop them.
  while (d < dateLines.length) out.push({ text: "", sub: "", dates: dateLines[d++] });
  return out;
}

export type EducationFields = { institution: string; qualification: string; from: string; to: string };

/** An education entry as fields for the editor. */
export function educationFields(e: EducationItem): EducationFields {
  const [from = "", to = ""] = e.dates.split(/\s+to\s+/);
  if (e.sub) {
    const [institution, qualification] = isInstitution(e.text) || !isInstitution(e.sub) ? [e.text, e.sub] : [e.sub, e.text];
    return { institution, qualification, from, to };
  }
  // One line: "MBA, Nanyang Business School, Singapore". The school is the first part naming one.
  const parts = e.text.split(",").map((x) => x.trim()).filter(Boolean);
  const at = parts.findIndex((x) => INSTITUTION.test(x) && !QUALIFICATION.test(x));
  if (at <= 0) return at === 0 ? { institution: parts.join(", "), qualification: "", from, to } : { institution: "", qualification: e.text, from, to };
  return { institution: parts.slice(at).join(", "), qualification: parts.slice(0, at).join(", "), from, to };
}

/** Fields back into the one line stored: "MBA, Nanyang Business School, 2012 - 2013". */
export function composeEducation(f: EducationFields): string {
  const dates = f.from.trim() ? (f.to.trim() ? `${f.from.trim()} - ${f.to.trim()}` : f.from.trim()) : "";
  return [f.qualification, f.institution, dates].map((x) => x.trim()).filter(Boolean).join(", ");
}

export type RoleFields = { title: string; company: string; city: string; from: string; to: string };

/** A role heading's lines as fields for the editor. `to` is "" for a role held now. */
export function roleFields(texts: string[]): RoleFields {
  const role = describeRole(texts);
  const joined = texts.join(" ");
  const m = joined.match(RANGE);
  let from = "", to = "";
  if (m) {
    const [a, b = ""] = m[0].split(/\s*(?:-|–|—|\bto\b)\s*/i);
    from = tidyDate(a);
    to = /present|now|current/i.test(b) ? "" : tidyDate(b);
  }
  // "Employer | City" was joined as "Employer, City": the employer is the line before the bar when there is one.
  const barLine = texts.find((t) => t.includes("|"));
  let company = "", city = "";
  if (barLine) {
    const parts = barLine.replace(RANGE, "").split("|").map((x) => tidy(x)).filter(Boolean);
    if (parts.length > 1 || !role.title || tidy(barLine.replace(RANGE, "")) !== role.title) { company = parts[0] ?? ""; city = parts.slice(1).join(", "); }
  }
  if (!company) {
    const [first = "", ...others] = role.where.split(",").map((x) => x.trim()).filter(Boolean);
    company = first;
    city = others.join(", ");
  }
  if (company === role.title) company = "";
  return { title: role.title, company, city, from, to };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "september 2010", "Sep. 2010", "2010" → "Sep 2010", "2010"; "" if it is not a month and year or a year. */
export function tidyDate(t: string): string {
  const m = t.trim().match(/^(?:([a-z]{3})[a-z]*\.?\s*)?((?:19|20)\d{2})$/i);
  if (!m) return "";
  const month = m[1] ? MONTHS.find((x) => x.toLowerCase() === m[1].toLowerCase()) : undefined;
  if (m[1] && !month) return "";
  return month ? `${month} ${m[2]}` : m[2];
}

/**
 * Fields back into heading lines the CV reader already knows: the title, then "Employer | City",
 * then the dates on a line of their own. Every reader of roles (the CV, Prepare, matching) groups
 * them as before.
 */
export function composeRole(f: RoleFields): string[] {
  const dates = `${f.from.trim()} - ${f.to.trim() || "Present"}`;
  return [f.title.trim(), f.city.trim() ? `${f.company.trim()} | ${f.city.trim()}` : `${f.company.trim()} |`, dates];
}

/** "MBA, IIM Kozhikode, 2015 - 2017" → text "MBA, IIM Kozhikode" and dates "2015 to 2017". */
export function splitTrailingDates(text: string): { text: string; dates: string } {
  const m = text.match(new RegExp(`(?:${MONTH})?${YEAR}(?:\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH})?${YEAR}|present|now|current))?\\s*$`, "i"));
  if (!m || m.index === undefined || m.index === 0) return { text, dates: "" };
  return { text: text.slice(0, m.index).replace(/[,\s]+$/, ""), dates: m[0].replace(/\s*(?:-|–|—)\s*/, " to ") };
}
