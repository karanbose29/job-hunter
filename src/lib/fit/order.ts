/**
 * Fit % and pay kept with each found posting, and the orders Jobs and Hunt can show. Both are
 * worked out by plain rules (no AI) when a posting is matched. Pay is read with `parsePay` and never
 * converted: postings in the candidate's own currency come before the rest, and postings with no
 * readable pay come last.
 */
import type { Preferences, ProfileData } from "@/lib/profile";
import type { SkillRules } from "@/lib/skills";
import { scoreJobFit } from "./score";
export { fitLabel } from "./assess";
import { parsePay } from "./match";

export type SortKey = "fit" | "pay" | "newest";
export const SORTS: { key: SortKey; label: string }[] = [
  { key: "fit", label: "Best fit" }, { key: "pay", label: "Highest pay" }, { key: "newest", label: "Newest" },
];
/** Hunt has no "Newest": it is a list of the best jobs to prepare. */
export const HUNT_SORTS = SORTS.filter((s) => s.key !== "newest");
export const DEFAULT_SORT: SortKey = "fit";

/** The sort in the URL (`?sort=pay`), or Best fit when it is missing or not one of `allowed`. */
export function readSort(value: unknown, allowed: { key: SortKey }[] = SORTS): SortKey {
  return allowed.find((s) => s.key === value)?.key ?? DEFAULT_SORT;
}
export const sortLabel = (key: SortKey) => SORTS.find((s) => s.key === key)!.label;

/** The candidate's own currency: the one their pay preference is written in, else rupees. */
export function homeCurrency(prefs: Pick<Preferences, "salary_preference">): string {
  return parsePay(prefs.salary_preference ?? "")?.currency ?? "INR";
}

export type PayKey = { pay_currency: string | null; pay_year_max: number | null; pay_home: boolean | null };

/** The top of the posted range, a year, in its own currency. Null for pay that cannot be read. */
export function payKey(compensation: string | null, home: string): PayKey {
  const pay = compensation ? parsePay(compensation) : null;
  if (!pay) return { pay_currency: null, pay_year_max: null, pay_home: null };
  const top = Math.round(pay.period === "month" ? pay.max * 12 : pay.max);
  return { pay_currency: pay.currency, pay_year_max: top, pay_home: pay.currency === home };
}

/** The posting's text the fit check reads: the catalog's full copy, else what is kept of it. */
export function postingText(f: { department?: string | null; summary?: string | null; catalog_jobs?: { details: string } | null }): string {
  return f.catalog_jobs?.details || [f.department, f.summary].filter(Boolean).join("\n");
}

/**
 * Fit % kept for sorting: scoreJobFit's percentage, the same one every card shows. Null when there
 * is too little of the posting to score (it then sorts below every scored job).
 */
export function fitPct(profile: ProfileData, prefs: Preferences, job: { title: string; company: string; location: string | null; description: string }, rules?: SkillRules): number | null {
  return scoreJobFit(profile, prefs, job, rules).percentage;
}
