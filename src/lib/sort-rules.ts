import { companyKey } from "@/lib/referrals";

/**
 * "Sort lower" rules from the reasons a candidate gives when skipping a match on Hunt. A rule names a
 * company, a place or an exact job title. It never hides a job and never puts a weaker fit above a
 * stronger one: among jobs that fit equally well, those it names come last.
 */
export const SORT_KINDS = ["company", "place", "title"] as const;
export type SortKind = (typeof SORT_KINDS)[number];
export type SortRule = { id: string; kind: SortKind; value: string; match_key: string; created_at: string };
export type RuleJob = { company: string; title: string; location?: string | null };

export const SORT_RULES_MAX = 100;
export const REASON_LABEL: Record<SortKind, string> = { company: "Not this company", place: "Wrong location", title: "Wrong role or level" };

const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();

/** The place a location names: its first part. "Bengaluru, Karnataka" is Bengaluru; "Remote (India)" stays as it is. */
export function placeOf(location: string | null | undefined): string | null {
  const first = squeeze((location ?? "").split(/[,;|]/)[0] ?? "");
  return first || null;
}

/** What a rule of this kind would name for this job, or null when the job has nothing to name (no location). */
export function ruleValue(kind: SortKind, job: RuleJob): string | null {
  const v = kind === "company" ? squeeze(job.company) : kind === "place" ? placeOf(job.location) : squeeze(job.title);
  return v ? v.slice(0, 300) : null;
}

/** How jobs are matched: the same as match_key in the database. */
export function keyOf(kind: SortKind, value: string): string {
  return kind === "company" ? companyKey(value) : squeeze(value).toLowerCase();
}

/** The rules that name this job. */
export function rulesFor(job: RuleJob, rules: SortRule[]): SortRule[] {
  return rules.filter((r) => {
    const v = ruleValue(r.kind, job);
    return v !== null && keyOf(r.kind, v) === r.match_key;
  });
}

/** "Jobs at Swiggy", "Jobs in Bengaluru", "Jobs titled Senior Product Manager". */
export function ruleLabel(r: Pick<SortRule, "kind" | "value">): string {
  return r.kind === "company" ? `Jobs at ${r.value}` : r.kind === "place" ? `Jobs in ${r.value}` : `Jobs titled ${r.value}`;
}

/** The note on a match that a rule moved down: "Sorted lower: Swiggy, Bengaluru". Null when none did. */
export function lowerNote(hits: SortRule[]): string | null {
  return hits.length ? `Sorted lower: ${hits.map((r) => r.value).join(", ")}` : null;
}
