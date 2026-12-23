/**
 * Plain text about runs on Job Hunter's AI: this month's own, top-up runs from referrals and
 * Insiders (migration 20270106100000_referrals_insiders.sql), and an Insider's 10 still to come.
 * Shared by Hunt, the dashboard and Settings, so they say the same thing.
 */

export const INSIDER_RUNS = 10;
export const REFERRAL_RUNS = 5;
export const REFERRAL_CAP = 5;

/** Runs as people read them: 4.75 stays 4.75, 3.0 is 3. */
export const runsNum = (n: number) => String(Math.round(n * 100) / 100);
const runsWord = (n: number) => `${runsNum(n)} ${n === 1 ? "run" : "runs"}`;

export type RunsLike = { monthly: number; extra: number; insiderWaiting: number };

/** What comes after the month's own runs: ", plus 10 extra runs", ", then your 10 Insider runs", or "". */
export function extraRunsText(q: RunsLike): string {
  const parts: string[] = [];
  if (q.extra > 0) parts.push(`plus ${runsWord(q.extra)} extra, kept until used`);
  if (q.insiderWaiting > 0) parts.push(`${q.extra > 0 ? "and" : "then"} your ${runsWord(q.insiderWaiting)} as an Insider`);
  return parts.length ? `, ${parts.join(" ")}` : "";
}

/** Whether to suggest joining Insiders: on Job Hunter's AI, not a member, never given the 10, and low on runs. */
export function suggestInsiders(q: RunsLike & { insider: boolean; insiderGiven: boolean }): boolean {
  return !q.insider && !q.insiderGiven && q.extra < 1 && q.monthly <= 1;
}
