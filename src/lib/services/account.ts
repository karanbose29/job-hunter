import type { Ctx } from "./types";

const TABLES = ["accounts", "profile_versions", "cv_documents", "jobs", "applications", "application_events", "notes", "assessments", "document_versions"] as const;

/** Everything we hold about this user, as JSON. CV files are listed by name; download links expire. */
export async function exportAll(ctx: Ctx) {
  const out: Record<string, unknown> = { exported_at: new Date().toISOString(), user_id: ctx.userId };
  for (const t of TABLES) {
    const { data, error } = await ctx.supabase.from(t).select("*").eq("user_id", ctx.userId);
    if (error) throw new Error(`export ${t}: ${error.message}`);
    out[t] = data;
  }
  return out;
}

/** Remove CV files, then the auth user (which cascades to every row). */
export async function deleteAccount(ctx: Ctx) {
  const { data: files } = await ctx.supabase.storage.from("cvs").list(ctx.userId, { limit: 1000 });
  if (files?.length) {
    const del = await ctx.supabase.storage.from("cvs").remove(files.map((f) => `${ctx.userId}/${f.name}`));
    if (del.error) throw new Error("delete files: " + del.error.message);
  }
  const res = await ctx.supabase.rpc("delete_my_account");
  if (res.error) throw new Error("delete account: " + res.error.message);
  await ctx.supabase.auth.signOut();
}
