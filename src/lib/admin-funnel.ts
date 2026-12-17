/**
 * /admin's candidate funnel: the counts admin_funnel returns (migration 20261231120000_admin_funnel.sql),
 * checked and put in order with each step's share of the one before. Pure, so it is tested on its own.
 */

export const STEPS = [
  ["signed_up", "Signed up", "Has an account (not in the bin)."],
  ["cv_in", "CV in", "Uploaded a CV or built one."],
  ["approved", "Profile approved", "Approved their profile at least once."],
  ["prepared", "Prepared a job", "Has documents prepared for at least one job."],
  ["applied", "Applied", "Marked at least one job as applied."],
] as const;
export type StepKey = (typeof STEPS)[number][0];

export type Funnel = {
  steps: { key: StepKey; label: string; hint: string; n: number; ofPrev: number | null; ofAll: number | null }[];
  active7d: number; applications: number; applicationsApplied: number;
};

const num = (v: unknown) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : 0;
};
const share = (n: number, of: number) => (of > 0 ? n / of : null);

export function readFunnel(raw: unknown): Funnel {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const counts = STEPS.map(([k]) => num(r[k]));
  return {
    steps: STEPS.map(([key, label, hint], i) => ({
      key, label, hint, n: counts[i],
      ofPrev: i === 0 ? null : share(counts[i], counts[i - 1]),
      ofAll: i === 0 ? null : share(counts[i], counts[0]),
    })),
    active7d: num(r.active_7d), applications: num(r.applications), applicationsApplied: num(r.applications_applied),
  };
}

/** "42%", "under 1%", or "—" when there is nothing to divide by. */
export function pct(v: number | null): string {
  if (v === null) return "—";
  if (v > 0 && v < 0.01) return "under 1%";
  return `${Math.round(v * 100)}%`;
}
