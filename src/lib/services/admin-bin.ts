import type { SupabaseClient } from "@supabase/supabase-js";
import { listCvFiles } from "./account";
import { UserError } from "./types";

/** One account in /admin's bin (migration 20261228100000_admin_bin.sql: admin_list_bin). */
export type BinRow = {
  user_id: string; email: string | null; name: string | null; reason: string | null;
  binned_at: string; purge_after: string; purging_at: string | null; binned_by_email: string | null;
};

const DAY = 24 * 60 * 60 * 1000;

/** Whole days until a binned account is deleted; 0 once its 30 days are up. */
export function daysLeft(purgeAfter: string, now = Date.now()): number {
  const ms = new Date(purgeAfter).getTime() - now;
  return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / DAY) : 0;
}

/** Binned accounts whose 30 days are up (or whose deletion stopped part way), oldest first. */
export function dueForPurge(rows: BinRow[], now = Date.now()): BinRow[] {
  return rows.filter((r) => r.purging_at !== null || daysLeft(r.purge_after, now) === 0);
}

/** What the database says when it refuses, in words for /admin. Anything else stays a plain error. */
const SAY: [RegExp, string][] = [
  [/your own account/, "You cannot bin your own account."],
  [/bin an admin/, "Another admin's account cannot be binned."],
  [/already in the bin/, "That account is already in the bin."],
  [/account is being deleted/, "That person is already deleting their own account."],
  [/no such account|not in the bin/, "That account is no longer there. Reload the page."],
  [/already started/, "Deletion has already started, so it cannot be restored. Delete it for good to finish."],
  [/type the email/, "Type their email to delete them before their 30 days are up."],
  [/does not match/, "That email does not match. Nothing was deleted."],
];

function refusal(message: string): Error {
  const said = SAY.find(([re]) => re.test(message));
  return said ? new UserError(said[1]) : new Error(message);
}

/** The admin's own sign-in, acting on another person's account. */
type Admin = { supabase: SupabaseClient };

export async function binAccount(a: Admin, user: string, reason: string | null) {
  const { error } = await a.supabase.rpc("admin_bin_account", { p_user: user, p_reason: reason });
  if (error) throw refusal(error.message);
}

export async function restoreAccount(a: Admin, user: string) {
  const { error } = await a.supabase.rpc("admin_restore_account", { p_user: user });
  if (error) throw refusal(error.message);
}

/**
 * Delete a binned account for good, the way self-deletion does: start (which confirms it and lets
 * this admin reach the account's CV files), remove every CV file, then delete the login, which
 * removes every row. `confirm` is the account's email, "empty bin", or null once 30 days are up.
 * If a step fails the account stays in the bin, marked as being deleted, and running this again
 * picks it up.
 */
export async function purgeAccount(a: Admin, user: string, confirm: string | null) {
  const begun = await a.supabase.rpc("admin_begin_purge", { p_user: user, p_confirm: confirm });
  if (begun.error) throw refusal(begun.error.message);
  const files = { supabase: a.supabase, userId: user };
  for (let round = 0; round < 50; round++) {
    const paths = await listCvFiles(files);
    if (paths.length === 0) break;
    for (let i = 0; i < paths.length; i += 100) {
      const del = await a.supabase.storage.from("cvs").remove(paths.slice(i, i + 100));
      if (del.error) throw new Error("delete files: " + del.error.message);
    }
  }
  const done = await a.supabase.rpc("admin_finish_purge", { p_user: user });
  if (done.error) throw new Error(done.error.message);
}
