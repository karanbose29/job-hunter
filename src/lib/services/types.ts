import type { SupabaseClient } from "@supabase/supabase-js";

/** A Supabase client acting as the signed-in user, plus that user's id. RLS enforces ownership. */
export type Ctx = { supabase: SupabaseClient; userId: string };

export const STAGES = ["saved", "preparing", "applied", "interviewing", "offer", "on_hold", "closed"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  saved: "Saved", preparing: "Ready", applied: "Applied",
  interviewing: "Interviewing", offer: "Offer", on_hold: "Ghosted", closed: "Closed",
};

/**
 * How a closed application ended. Cards closed before outcomes existed may have none, only a note.
 * "ghosted" is an employer that never replied and that the candidate gave up on; the Ghosted column
 * (stage on_hold) is for quiet ones that are still open.
 */
export const OUTCOMES = ["accepted", "rejected", "withdrawn", "ghosted"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const OUTCOME_LABEL: Record<Outcome, string> = { accepted: "Offer accepted", rejected: "Rejected", withdrawn: "Withdrew", ghosted: "Ghosted permanently" };

export class UserError extends Error {}

export function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): NonNullable<T> {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  if (res.data === null) throw new Error(`${what}: not found`);
  return res.data as NonNullable<T>;
}

/** A read that may find nothing: returns null when absent, but throws when the read itself failed. */
export function maybe<T>(res: { data: T | null; error: { message: string } | null }, what: string): T | null {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID_RE.test(s);
