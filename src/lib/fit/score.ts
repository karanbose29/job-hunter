/**
 * The one fit score every surface shows: Jobs, Hunt, the job's own page and the Chrome extension's
 * preview. Plain rules, no AI. A score is only given when there is enough of the posting to judge:
 * at least MIN_FIT_TEXT characters and MIN_REQUIREMENTS requirements. With less, the job is "open
 * to check" and has no percentage, so a posting with no description can never show 100% from one
 * line, or float above jobs that were really checked.
 */
import type { Preferences, ProfileData } from "@/lib/profile";
import { NO_SKILL_RULES, skillsFoundInCv, type SkillRules } from "@/lib/skills";
import { assessFit, fitScore, type Assessment, type FitScore, type JobInput } from "./assess";
import { skillsIn } from "./match";

export const MIN_FIT_TEXT = 200;
export const MIN_REQUIREMENTS = 3;
export const OPEN_TO_CHECK = "Fit: open to check";
const SKILLS_SHOWN = 10;
const GAPS_SHOWN = 5;

export type FitStatus = "scored" | "insufficient_text";
export type JobFit = {
  fitStatus: FitStatus;
  /** Null unless scored. */
  percentage: number | null;
  bucket: FitScore["label"] | null;
  displayLabel: string;
  matched: number;
  checked: number;
  /** The candidate's skills the posting names. */
  matchedSkills: string[];
  /** Skills the posting names that the candidate's profile does not list. */
  missingSkills: string[];
  /** Requirements the approved profile does not show, as the posting words them. */
  gapNotes: string[];
  assessment: Assessment;
};

/**
 * A posting's text as every surface scores it: one line per line, spaces squeezed within lines,
 * at most one blank line in a row. Line breaks are kept: they mark the bullets requirements are read from.
 */
export function fitText(text: string | null | undefined): string {
  return (text ?? "").replace(/\r\n?/g, "\n").split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n").trim();
}

/** Whether a check of this text, with this many requirements read from it, can be given a percentage. */
export const enoughToScore = (text: string, requirementsFound: number) =>
  text.length >= MIN_FIT_TEXT && requirementsFound >= MIN_REQUIREMENTS;

/**
 * The headline, skills and gaps for a fit check already made (a saved job's stored check), read
 * against the same text. scoreJobFit is this applied to a fresh check.
 */
export function fitOutcome(assessment: Assessment, text: string, profile: Pick<ProfileData, "skills">, rules: SkillRules = NO_SKILL_RULES): JobFit {
  const clean = fitText(text);
  const score = fitScore(assessment);
  const scored = enoughToScore(clean, assessment.requirements_found) && score !== null;
  const matchedSkills = skillsIn(clean, profile.skills).slice(0, SKILLS_SHOWN);
  const have = new Set([...profile.skills, ...matchedSkills].map((s) => s.trim().toLowerCase()));
  const missingSkills = skillsFoundInCv(clean, rules).filter((s) => !have.has(s.toLowerCase())).slice(0, SKILLS_SHOWN);
  return {
    fitStatus: scored ? "scored" : "insufficient_text",
    percentage: scored ? score.percent : null,
    bucket: scored ? score.label : null,
    displayLabel: scored ? `Fit: ${score.percent}% ${score.label}` : OPEN_TO_CHECK,
    matched: scored ? score.matched : 0,
    checked: scored ? score.checked : 0,
    matchedSkills,
    missingSkills,
    gapNotes: assessment.gaps.map((g) => g.requirement).slice(0, GAPS_SHOWN),
    assessment,
  };
}

/** Score a posting for the candidate. The same call, on the same text, gives the same answer everywhere. */
export function scoreJobFit(profile: ProfileData, prefs: Preferences, job: JobInput, rules: SkillRules = NO_SKILL_RULES): JobFit {
  const description = fitText(job.description);
  return fitOutcome(assessFit(profile, prefs, { ...job, description }), description, profile, rules);
}

/** The percentage stored for sorting (null sorts below every scored job). */
export const fitPercent = (profile: ProfileData, prefs: Preferences, job: JobInput, rules?: SkillRules) =>
  scoreJobFit(profile, prefs, job, rules).percentage;
