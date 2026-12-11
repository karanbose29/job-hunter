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

export type RoleGroup<F extends Pick<Fact, "kind" | "text">> = { head: F | null; lines: F[] };

/** Experience facts in order, each role line starting a group. Lines before any role line form a group with no head. */
export function groupExperience<F extends Pick<Fact, "kind" | "text">>(facts: F[]): RoleGroup<F>[] {
  const out: RoleGroup<F>[] = [];
  let cur: RoleGroup<F> | null = null;
  for (const f of facts) {
    if (sectionOf(f.kind) !== "experience") continue;
    if (isRoleLine(f.text)) {
      cur = { head: f, lines: [] };
      out.push(cur);
    } else {
      if (!cur) {
        cur = { head: null, lines: [] };
        out.push(cur);
      }
      cur.lines.push(f);
    }
  }
  return out;
}

/** "MBA, IIM Kozhikode, 2015 - 2017" → text "MBA, IIM Kozhikode" and dates "2015 to 2017". */
export function splitTrailingDates(text: string): { text: string; dates: string } {
  const m = text.match(new RegExp(`(?:${MONTH})?${YEAR}(?:\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH})?${YEAR}|present|now|current))?\\s*$`, "i"));
  if (!m || m.index === undefined || m.index === 0) return { text, dates: "" };
  return { text: text.slice(0, m.index).replace(/[,\s]+$/, ""), dates: m[0].replace(/\s*(?:-|–|—)\s*/, " to ") };
}
