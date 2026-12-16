import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { anonClient } from "@/lib/supabase/anon";

/**
 * The controlled beta (migration 20261225100000_beta_access.sql). While approval is required, new
 * accounts wait on /waiting until the founder approves them on /admin, unless they came with an
 * invited email or a code. A /join link keeps its group name and any code in a cookie, so they
 * reach the account even through Google or LinkedIn sign-in.
 */

export type BetaStatus = "waiting" | "approved" | "declined";

/** Cookie set by /join links: the group the link was shared in, and an optional code. */
export const JOIN_COOKIE = "jh_join";
export const JOIN_COOKIE_DAYS = 30;

/** Whether new accounts wait for approval. On any failure (or before the migration) it says no. */
export async function approvalRequired(): Promise<boolean> {
  try {
    const { data, error } = await anonClient().rpc("approval_required");
    return !error && data === true;
  } catch {
    return false;
  }
}

/**
 * The signed-in account's status. An account with no row is approved (accounts from before the
 * beta). If the check fails, the account is treated as approved: the database still refuses
 * Job Hunter's AI to waiting accounts, so a failed check cannot spend AI credit.
 */
export async function betaStatus(supabase: SupabaseClient, userId: string): Promise<BetaStatus> {
  try {
    const { data, error } = await supabase.from("beta_access").select("status").eq("user_id", userId).maybeSingle();
    if (error || !data) return "approved";
    return data.status as BetaStatus;
  } catch {
    return "approved";
  }
}

/** An invite code as typed: trimmed and in capitals, as the codes are stored. Empty means none. */
export function normaliseInviteCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase().slice(0, 40) : "";
}

/** A group name from a /join link: lower case letters, digits and hyphens. Empty means none. */
export function normaliseJoinSource(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60) : "";
}

export type JoinInfo = { source: string; code: string };

/** Reads the /join cookie. Anything malformed reads as no group and no code. */
export function readJoinCookie(value: string | undefined): JoinInfo {
  if (!value) return { source: "", code: "" };
  try {
    const parsed = JSON.parse(value) as { s?: unknown; c?: unknown };
    return { source: normaliseJoinSource(parsed.s), code: normaliseInviteCode(parsed.c) };
  } catch {
    return { source: "", code: "" };
  }
}

export const writeJoinCookie = (info: JoinInfo) => JSON.stringify({ s: info.source, c: info.code });
