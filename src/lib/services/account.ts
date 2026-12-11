import type { Ctx } from "./types";

const TABLES = ["accounts", "profile_versions", "cv_documents", "jobs", "applications", "application_events", "notes", "assessments", "handoff_requests", "document_versions"] as const;
const PAGE = 500;
const BUCKET = "cvs";
/** How long the CV download links in an export work. */
export const EXPORT_LINK_SECONDS = 24 * 60 * 60;

/** Read every row of one table for this user, a page at a time, so nothing is cut off at the API's row cap. */
async function allRows(ctx: Ctx, table: string) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await ctx.supabase.from(table).select("*").eq("user_id", ctx.userId)
      .order("created_at", { ascending: true }).order(table === "accounts" ? "user_id" : "id", { ascending: true })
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
    about: "Every record Job Hunter holds for your account. cv_files has a link to each original CV you uploaded; the links stop working 24 hours after this export was made.",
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

/**
 * Delete the account. Files go first, a page at a time, and every error stops the process
 * before the account is touched, so a failure leaves a working account that can simply try
 * again. Only when no files remain is the user deleted (which removes every row); the
 * database refuses that step while files remain.
 */
export async function deleteAccount(ctx: Ctx) {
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
  await ctx.supabase.auth.signOut();
}
