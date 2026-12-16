import { listedRole } from "@/lib/preference-values";
import type { Ctx } from "./types";

/**
 * The role title bank (migration 20261227100000_role_title_bank.sql): titles candidates use that
 * are not on the role list, counted without who, for the founder to review on /admin.
 */

/** Titles approved on /admin, for the role picker. A failure here never stops the profile page. */
export async function approvedRoleTitles(ctx: Pick<Ctx, "supabase">): Promise<string[]> {
  const res = await ctx.supabase.rpc("approved_role_titles");
  if (res.error) {
    console.error("[approved role titles]", res.error.code ?? "error");
    return [];
  }
  return ((res.data ?? []) as string[]).filter((t) => typeof t === "string" && t && !listedRole(t));
}

export type BankRow = { key: string; title: string; uses: number; status: "pending" | "approved" | "rejected"; approved_title: string | null; last_seen: string };

/** Candidates who used a title before /admin marks it as worth a look. */
export const SUGGEST_AT = 3;

/**
 * The bank split for /admin: titles waiting for review (most used first) and approved ones.
 * Titles already on the role list are left out; rejected ones are not shown again.
 */
export function splitBank(rows: BankRow[]): { pending: BankRow[]; approved: BankRow[] } {
  const own = rows.filter((r) => !listedRole(r.title));
  return { pending: own.filter((r) => r.status === "pending"), approved: own.filter((r) => r.status === "approved") };
}
