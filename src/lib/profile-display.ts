import type { Fact } from "@/lib/profile";

/**
 * Display-only helpers for the profile page. They group the flat fact list the way a CV reads
 * (each role with its lines) without changing what is stored: fact ids and order stay as they are.
 */

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s*";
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
 * - "Title Jan 2021 - Present" then "Employer", or the employer first, when one line names a job.
 * Projects have a heading of their own, with no dates.
 * Returns the index ranges [start, end] of each heading, in order.
 */
function findHeads(texts: string[]): [number, number][] {
  const heads: [number, number][] = [];
  let floor = 0; // lines before this belong to an earlier heading
  const free = (j: number) => j >= floor && j < texts.length && heady(texts[j]) && !RANGE.test(texts[j]);
  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    const m = t.match(RANGE);
    if (t === PROJECTS_HEADING) {
      heads.push([i, i]);
      floor = i + 1;
      continue;
    }
    if (!m || m.index === undefined || t.length > 120) continue;
    const rest = tidy(t.slice(0, m.index) + " " + t.slice(m.index + m[0].length));
    let head: [number, number] | null = null;
    if (!t.includes("|") && isRoleLine(t)) head = [i, i];
    else if (!rest) {
      // Dates on their own line: the heading is the line or two above.
      if (free(i - 1) && texts[i - 1].includes("|")) head = free(i - 2) && !texts[i - 2].includes("|") ? [i - 2, i] : [i - 1, i];
      else if (free(i - 1)) head = [i - 1, i];
    } else if (rest.includes("|")) {
      // "Employer | City dates": the title is usually the line above.
      head = free(i - 1) && !texts[i - 1].includes("|") ? [i - 1, i] : [i, i];
    } else if (free(i + 1) && texts[i + 1].includes("|") && heady(rest)) {
      // "Title dates" followed by "Employer | City".
      head = [i, i + 1];
    } else if (free(i + 1) && heady(rest) && shortName(rest.replace(/\s*\([^)]*\)/g, "")) && shortName(texts[i + 1]) && JOB_WORD.test(rest) !== JOB_WORD.test(texts[i + 1])) {
      // "Title dates" followed by "Employer", or the other way round.
      head = [i, i + 1];
    }
    if (head) {
      heads.push(head);
      floor = head[1] + 1;
      i = head[1];
    }
  }
  return heads;
}

/** Experience facts in order, grouped under role headings. Lines before the first heading form a group with no heading. */
export function groupExperience<F extends Pick<Fact, "kind" | "text">>(facts: F[]): RoleGroup<F>[] {
  const xs = facts.filter((f) => sectionOf(f.kind) === "experience");
  const heads = findHeads(xs.map((f) => f.text));
  const out: RoleGroup<F>[] = [];
  let h = 0;
  for (let i = 0; i < xs.length; i++) {
    if (h < heads.length && heads[h][0] === i) {
      const head = xs.slice(i, heads[h][1] + 1);
      out.push({ head, role: describeRole(head.map((f) => f.text)), lines: [] });
      i = heads[h][1];
      h++;
    } else {
      if (out.length === 0) out.push({ head: [], role: null, lines: [] });
      out[out.length - 1].lines.push(xs[i]);
    }
  }
  return out;
}

export type EducationItem = { text: string; sub: string; dates: string };

/**
 * Education lines as entries. CVs often put the school, the degree and the dates on separate lines,
 * sometimes with every date at the end. When the counts line up, lines are paired in order; otherwise
 * each line is its own entry, with any dates at its end split off.
 */
export function groupEducation(texts: string[]): EducationItem[] {
  const dateLines = texts.filter((t) => DATES_ONLY.test(t));
  const entries = texts.filter((t) => !DATES_ONLY.test(t));
  const d = dateLines.map((t) => fmtDates(t.trim()));
  if (d.length > 0 && entries.length === 2 * d.length) {
    return d.map((dates, i) => ({ text: entries[2 * i], sub: entries[2 * i + 1], dates }));
  }
  if (d.length > 0 && entries.length === d.length) {
    return entries.map((text, i) => ({ text, sub: "", dates: d[i] }));
  }
  return texts.map((t) => (DATES_ONLY.test(t) ? { text: "", sub: "", dates: fmtDates(t.trim()) } : { ...splitTrailingDates(t), sub: "" }));
}

/** "MBA, IIM Kozhikode, 2015 - 2017" → text "MBA, IIM Kozhikode" and dates "2015 to 2017". */
export function splitTrailingDates(text: string): { text: string; dates: string } {
  const m = text.match(new RegExp(`(?:${MONTH})?${YEAR}(?:\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH})?${YEAR}|present|now|current))?\\s*$`, "i"));
  if (!m || m.index === undefined || m.index === 0) return { text, dates: "" };
  return { text: text.slice(0, m.index).replace(/[,\s]+$/, ""), dates: m[0].replace(/\s*(?:-|–|—)\s*/, " to ") };
}
