/**
 * Custom credit amounts on /admin (migration 20261229100000_custom_credits.sql: admin_adjust_credits).
 * A person holds at most 100 extra Prepare runs a month and 20 extra free CV builds.
 */
export const MAX_RUNS = 100;
export const MAX_CV = 20;
/** Everyone's own allowance: HOSTED_MONTHLY_RUNS in services/hunt.ts (server-only), and one free CV build. */
const BASE_RUNS = 5, BASE_CV = 1;

/** A whole number from a form box, between -max and max; blank is 0. Null when it is not one. */
export function parseAmount(v: unknown, max: number): number | null {
  const s = typeof v === "string" ? v.trim().replace(/^\+/, "") : "";
  if (s === "") return 0;
  if (!/^-?\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n >= -max && n <= max ? n : null;
}

/** What the database actually changed: the amounts given (minus when taken back) and the new extras held. */
export type Adjusted = { runs: number; cv: number; bonus: number; cv_bonus: number };

const runsWord = (n: number) => `${n} Prepare ${n === 1 ? "run" : "runs"}`;
const cvWord = (n: number) => `${n} free CV ${n === 1 ? "build" : "builds"}`;

/** The message after a change, saying plainly when a limit meant less than asked was given. */
export function adjustedMessage(who: string, asked: { runs: number; cv: number }, got: Adjusted): string {
  const gave: string[] = [], took: string[] = [];
  if (got.runs) (got.runs > 0 ? gave : took).push(runsWord(Math.abs(got.runs)));
  if (got.cv) (got.cv > 0 ? gave : took).push(cvWord(Math.abs(got.cv)));
  if (gave.length + took.length === 0) {
    return `Nothing changed for ${who}: they already have ${got.bonus} extra runs and ${got.cv_bonus} extra CV builds, and a person holds 0 to ${MAX_RUNS} and 0 to ${MAX_CV}.`;
  }
  const said = [
    gave.length ? `gave ${gave.join(" and ")} to ${who}` : "",
    took.length ? `took back ${took.join(" and ")} from ${who}` : "",
  ].filter(Boolean).join(", and ");
  const capped = (asked.runs !== 0 && got.runs !== asked.runs) || (asked.cv !== 0 && got.cv !== asked.cv);
  const cvs = BASE_CV + got.cv_bonus;
  const now = `They now have ${BASE_RUNS + got.bonus} runs a month and ${cvs} free CV ${cvs === 1 ? "build" : "builds"}.`;
  return `${said[0].toUpperCase()}${said.slice(1)}. ${now}${capped ? ` That is less than you asked: a person holds 0 to ${MAX_RUNS} extra runs and 0 to ${MAX_CV} extra CV builds.` : ""}`;
}
