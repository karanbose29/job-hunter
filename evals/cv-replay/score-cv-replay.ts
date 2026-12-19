/**
 * Scores the CV reader on the invented CVs in fixtures.ts: free, no AI, part of `npm test`.
 * Each metric is the share of CVs (or skills) the reader got right, from 0 to 1.
 */
import { draftProfileFromText, NO_RULES, type ReaderRules } from "@/lib/cv/parse";
import { groupExperience, PROJECTS_HEADING } from "@/lib/profile-display";
import type { CvFixture } from "./fixtures";

export type ReplayScores = {
  name_accuracy: number; headline_accuracy: number; dates_accuracy: number; roles_count_accuracy: number;
  skills_precision: number; skills_recall: number; overall_score: number;
};
export type FixtureResult = {
  id: string; name: boolean; headline: boolean; dates: boolean; roles: boolean;
  skills: { found: number; right: number; expected: number; missed: string[]; extra: string[] };
};

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
/** Dates compared as words: a dash or "to" between them, "now", "till date" or "current" for Present. */
export const normDates = (s: string) =>
  norm(s).replace(/\b(?:till|to) date\b/g, "- present").replace(/\b(current|now|ongoing)\b/g, "present").replace(/\s*(?:[–—-]|\bto\b)\s*/g, " - ");

export function scoreFixture(f: CvFixture, rules: ReaderRules = NO_RULES, now = new Date("2026-12-18T00:00:00Z")): FixtureResult {
  const { data } = draftProfileFromText(f.text, now, rules);
  // Projects sit under a heading of their own, which is not a job.
  const roles = groupExperience(data.facts).flatMap((g) => (g.role && g.head[0]?.text !== PROJECTS_HEADING ? [g.role] : []));
  const dates = (rs: { dates: string }[]) => rs.map((r) => normDates(r.dates)).sort().join("|");
  const got = new Map(data.skills.map((s) => [norm(s), s]));
  const want = new Map(f.expect.skills.map((s) => [norm(s), s]));
  return {
    id: f.id,
    name: norm(data.full_name) === norm(f.expect.name),
    headline: norm(data.headline) === norm(f.expect.headline),
    dates: dates(roles) === dates(f.expect.roles),
    roles: roles.length === f.expect.roles.length,
    skills: {
      found: got.size,
      right: [...got.keys()].filter((k) => want.has(k)).length,
      expected: want.size,
      missed: [...want.entries()].filter(([k]) => !got.has(k)).map(([, s]) => s),
      extra: [...got.entries()].filter(([k]) => !want.has(k)).map(([, s]) => s),
    },
  };
}

const share = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : 1);
const round = (n: number) => Math.round(n * 1000) / 1000;

export function scoreAll(fixtures: CvFixture[], rules: ReaderRules = NO_RULES): { scores: ReplayScores; results: FixtureResult[] } {
  const results = fixtures.map((f) => scoreFixture(f, rules));
  const found = results.reduce((n, r) => n + r.skills.found, 0);
  const right = results.reduce((n, r) => n + r.skills.right, 0);
  const expected = results.reduce((n, r) => n + r.skills.expected, 0);
  const parts = {
    name_accuracy: share(results.map((r) => r.name)),
    headline_accuracy: share(results.map((r) => r.headline)),
    dates_accuracy: share(results.map((r) => r.dates)),
    roles_count_accuracy: share(results.map((r) => r.roles)),
    skills_precision: found ? right / found : 1,
    skills_recall: expected ? right / expected : 1,
  };
  const values = Object.values(parts);
  const scores = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, round(v)])) as Omit<ReplayScores, "overall_score">;
  return { scores: { ...scores, overall_score: round(values.reduce((a, b) => a + b, 0) / values.length) }, results };
}
