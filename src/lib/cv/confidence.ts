import type { ProfileData } from "@/lib/profile";
import { groupExperience, isEducationLine, PROJECTS_HEADING } from "@/lib/profile-display";
import { cvLines } from "./parse";

/**
 * Whether a draft seems to be missing jobs that the CV's text has. Free, with no AI: it compares the
 * jobs in the draft with the dates in the text, which does not depend on how the CV is laid out. It
 * cannot tell when the right number of jobs was read with a wrong title or employer.
 */

const YEAR = String.raw`(?:19|20)\d{2}`;
const POINT = String.raw`(?:(?:[A-Za-z]{3,9}\.?,?\s*)?(?:${YEAR}|['’]\d{2})|(?:0?[1-9]|1[0-2])[/.-](?:${YEAR}|\d{2}))`;
/** A date range in more spellings than the reader knows: "Apr'20 - Present", "04.2020 - 03.2022", "2019 till date". */
const DATE_RANGE = new RegExp(String.raw`(?<![\d.])${POINT}\s*(?:-|–|—|\bto\b|\btill\b|\buntil\b)\s*(?:${POINT}(?!\d)|present|current|now|till date|date|ongoing|today)`, "i");
export const hasDateRange = (line: string) => DATE_RANGE.test(line);

const A_YEAR = new RegExp(String.raw`\b${YEAR}\b`);
const STUDY = /\b(?:university|college|school|institute|b\.?tech|b\.?com|b\.?sc|b\.?e|mba|degree|class (?:x|xii))\b/i;
const MARK = /^(?:[•●▪◦‣\-–*·]|\d+[.)])\s+/;
/** Fewer jobs than this share of the CV's date ranges means some were missed. */
const ENOUGH = 0.75;

/** The jobs in a profile, projects left out. */
export const jobsIn = (data: Pick<ProfileData, "facts">) =>
  groupExperience(data.facts).flatMap((g) => (g.role && g.head[0]?.text !== PROJECTS_HEADING ? [g.role] : []));

export function missesJobs(text: string, data: Pick<ProfileData, "facts">): boolean {
  // Dates in education, awards and projects, and inside a bullet, are not jobs.
  const projects = data.facts.findIndex((f) => f.text === PROJECTS_HEADING);
  const elsewhere = new Set(data.facts.filter((f, i) => ["education", "certification", "achievement"].includes(f.kind) || (projects >= 0 && i >= projects)).map((f) => f.text));
  const work = cvLines(text).filter((l) => !MARK.test(l) && !l.includes("@") && !STUDY.test(l) && !isEducationLine(l) && !elsewhere.has(l));
  const jobs = jobsIn(data).length;
  const ranges = work.filter(hasDateRange).length;
  return jobs === 0 ? ranges > 0 || work.some((l) => A_YEAR.test(l)) : jobs < ranges * ENOUGH;
}
