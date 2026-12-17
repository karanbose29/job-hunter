import type { Match } from "./match";

/**
 * Where a matched posting belongs, from the rule-based match alone (no AI, no score):
 * - priority: meets every preference that could be checked, nothing left to check, and mentions some of their skills;
 * - worth_exploring: relevant, but something only partly fits or no skills are mentioned;
 * - needs_clarification: nothing conflicts, but the posting leaves out something they care about, such as pay;
 * - skip: conflicts with a preference they set.
 * There is no "stretch": matching knows nothing about seniority or years of experience, so it cannot tell.
 */
export const BUCKETS = ["priority", "worth_exploring", "needs_clarification", "skip"] as const;
export type Bucket = (typeof BUCKETS)[number];

export const BUCKET_LABEL: Record<Bucket, string> = {
  priority: "Matches your preferences",
  worth_exploring: "Worth a look",
  needs_clarification: "Check the details",
  skip: "Outside your preferences",
};

export function matchBucket(m: Pick<Match, "level" | "criteria" | "to_check">): Bucket {
  if (m.level === "misses") return "skip";
  if (m.level === "meets" && m.to_check > 0) return "needs_clarification";
  const skills = m.criteria.find((c) => c.topic === "Skills")?.result;
  if (m.level === "meets" && skills !== "misses") return "priority";
  return "worth_exploring";
}
