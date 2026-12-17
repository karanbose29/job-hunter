import "server-only";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { dueForPurge, purgeAccount, type BinRow } from "./admin-bin";

/** Admins only (public.app_admins); anyone else gets a plain "not found". Every database function checks again. */
export async function requireAdmin() {
  const ctx = await requireUser();
  const { data } = await ctx.supabase.rpc("is_admin");
  if (data !== true) notFound();
  return ctx;
}

/** Delete binned accounts whose 30 days are up, a few each time /admin opens. Failures stay in the bin for next time. */
export async function purgeDue(a: Awaited<ReturnType<typeof requireAdmin>>, rows: BinRow[]) {
  let done = 0, failed = 0;
  for (const r of dueForPurge(rows).slice(0, 5)) {
    try { await purgeAccount(a, r.user_id, null); done++; }
    catch (e) { failed++; console.error("admin bin: purge failed", e instanceof Error ? e.message : "unknown"); }
  }
  return { done, failed };
}

