import { maybe, type Ctx } from "./types";

const TABLES = ["account_deletions", "accounts", "profile_versions", "cv_documents", "cv_upload_attempts", "jobs", "applications", "application_events", "notes", "assessments", "handoff_requests", "document_versions", "job_sources", "found_jobs", "saved_answers", "message_drafts", "contacts", "application_contacts", "tasks", "alert_settings", "alert_deliveries", "email_choices", "catalog_deliveries", "user_ai_connections", "inbound_verifications", "company_watchlist", "assistant_actions", "hunt_sort_rules", "cv_parse_metrics", "learning_signals", "user_messaging_links", "assistant_messages", "follow_up_dates", "insiders", "referrals"] as const;
/** Tables whose rows have no created_at; ordered by this column instead. */
const ORDER_BY: Record<string, string> = { account_deletions: "requested_at", found_jobs: "first_seen_at", catalog_deliveries: "delivered_at", inbound_verifications: "received_at", follow_up_dates: "set_at", insiders: "agreed_at" };
const PAGE = 500;
const BUCKET = "cvs";
/** How long the CV download links in an export work. */
export const EXPORT_LINK_SECONDS = 24 * 60 * 60;

/** Read every row of one table for this user, a page at a time, so nothing is cut off at the API's row cap. */
async function allRows(ctx: Ctx, table: string) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await ctx.supabase.from(table).select("*").eq("user_id", ctx.userId)
      .order(ORDER_BY[table] ?? "created_at", { ascending: true })
      .order(["accounts", "account_deletions", "alert_settings", "email_choices", "catalog_deliveries", "inbound_verifications", "insiders", "referrals"].includes(table) ? "user_id" : "id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`export ${table}: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Every file name under this user's folder in CV storage, a page at a time. */
export async function listCvFiles(ctx: Ctx): Promise<string[]> {
  const names: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await ctx.supabase.storage.from(BUCKET).list(ctx.userId, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error("list CV files: " + error.message);
    names.push(...(data ?? []).filter((f) => f.id).map((f) => `${ctx.userId}/${f.name}`));
    if (!data || data.length < 100) return names;
  }
}

/**
 * Everything we hold about this user, as JSON: every row of every table, and a download
 * link for each original CV file (links work for 24 hours; the files themselves stay private).
 */
export async function exportAll(ctx: Ctx) {
  const out: Record<string, unknown> = {
    exported_at: new Date().toISOString(),
    user_id: ctx.userId,
    about: "The records Job Hunter holds for your account, without your sign-in details or any AI key. cv_files has a link to each original CV you uploaded; the links stop working 24 hours after this export was made.",
  };
  for (const t of TABLES) out[t] = await allRows(ctx, t);
  const paths = await listCvFiles(ctx);
  const files: { path: string; download_url: string | null; error?: string }[] = [];
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const { data, error } = await ctx.supabase.storage.from(BUCKET).createSignedUrls(batch, EXPORT_LINK_SECONDS, { download: true });
    if (error) throw new Error("sign CV links: " + error.message);
    for (const d of data ?? []) files.push({ path: d.path ?? "", download_url: d.signedUrl || null, ...(d.error ? { error: d.error } : {}) });
  }
  out.cv_files = files;
  return out;
}

export type DeletionState = { requested_at: string; attempts: number; last_attempt_at: string; last_error: string | null };

/** The pending deletion request, if one was started and has not finished. */
export async function getDeletionState(ctx: Ctx): Promise<DeletionState | null> {
  return maybe(await ctx.supabase.from("account_deletions").select("requested_at, attempts, last_attempt_at, last_error")
    .eq("user_id", ctx.userId).maybeSingle(), "load deletion state") as DeletionState | null;
}

/**
 * Delete the account, or resume a deletion that stopped part-way.
 *
 * 1. Record the request. From then on the database refuses new rows, edits and CV files for
 *    this account, so nothing can be added behind the cleanup. Asking again resumes it.
 * 2. Remove CV files a page at a time, repeating until none remain (a file stored by an upload
 *    that was already under way is caught by the next round).
 * 3. Delete the login, which removes every row. The database refuses this while files remain.
 *
 * Files and the login cannot be removed in one transaction. If a step fails, the account stays
 * frozen with the reason recorded, and "Finish deleting" on the Account page picks it up again.
 */
export async function deleteAccount(ctx: Ctx) {
  const begun = await ctx.supabase.rpc("begin_account_deletion");
  if (begun.error) throw new Error("start deletion: " + begun.error.message);
  try {
    for (let round = 0; round < 50; round++) {
      const paths = await listCvFiles(ctx);
      if (paths.length === 0) break;
      for (let i = 0; i < paths.length; i += 100) {
        const del = await ctx.supabase.storage.from(BUCKET).remove(paths.slice(i, i + 100));
        if (del.error) throw new Error("delete files: " + del.error.message);
      }
    }
    if ((await listCvFiles(ctx)).length > 0) throw new Error("delete files: some files remain");
    const res = await ctx.supabase.rpc("delete_my_account");
    if (res.error) throw new Error("delete account: " + res.error.message);
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown";
    // Best effort: the request itself is already saved, so a failure here changes nothing.
    await ctx.supabase.rpc("note_deletion_error", { p_error: message });
    throw e;
  }
  await ctx.supabase.auth.signOut();
}
