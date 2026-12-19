/** "Delete my CV and profile", against LOCAL Supabase only, through the real services. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { addJob } from "@/lib/services/applications";
import { createHandoffRequest } from "@/lib/services/documents";
import { approveDraft, deleteCvAndProfile, getAccount, getProfileState, saveDraft, startManualDraft, uploadCv } from "@/lib/services/profile";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });

async function makeUser(): Promise<{ supabase: SupabaseClient; userId: string }> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}

/** An approved profile with a request prepared from it, a job, and a newer draft from an uploaded CV file. */
async function withEverything() {
  const ctx = await makeUser();
  await startManualDraft(ctx);
  await saveDraft(ctx, profileDataSchema.parse({ full_name: "Synthetic Candidate", facts: [{ id: "F1", kind: "achievement", text: "Ran pricing tests in two regions" }] }),
    preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
  await approveDraft(ctx);
  const { job } = await addJob(ctx, { title: "Analyst", company: "Acme", description: "Pricing" });
  await createHandoffRequest(ctx, job.id, ["F1"], false);
  await uploadCv(ctx, new File([readFileSync("fixtures/synthetic-cv.docx")], "synthetic-cv.docx"));
  return { ctx, jobId: job.id };
}
const count = async (table: string, userId: string) => (await admin.from(table).select("id", { count: "exact", head: true }).eq("user_id", userId)).count;

describe("delete my CV and profile", () => {
  it("removes CV files, CV text, every profile version and what was prepared from them, and keeps the rest", async () => {
    const { ctx, jobId } = await withEverything();
    const other = await withEverything();
    const trial = (await getAccount(ctx))?.trial_started_at;
    expect(trial).toBeTruthy();
    expect((await admin.storage.from("cvs").list(ctx.userId)).data).toHaveLength(1);
    expect(await count("profile_versions", ctx.userId)).toBe(2);

    await deleteCvAndProfile(ctx);

    expect((await admin.storage.from("cvs").list(ctx.userId)).data).toEqual([]);
    for (const t of ["profile_versions", "cv_documents", "handoff_requests"]) expect(await count(t, ctx.userId), t).toBe(0);
    expect(await getProfileState(ctx)).toEqual({ draft: null, approved: null });
    // The job, its application and the free period stay.
    expect((await admin.from("jobs").select("id").eq("id", jobId)).data).toHaveLength(1);
    expect(await count("applications", ctx.userId)).toBe(1);
    expect((await getAccount(ctx))?.trial_started_at).toBe(trial);
    // Someone else's are untouched.
    expect(await count("profile_versions", other.ctx.userId)).toBe(2);
    expect((await admin.storage.from("cvs").list(other.ctx.userId)).data).toHaveLength(1);

    // Starting again works, and doing it twice is harmless.
    await deleteCvAndProfile(ctx);
    await uploadCv(ctx, new File([readFileSync("fixtures/synthetic-cv.docx")], "synthetic-cv.docx"));
    expect((await getProfileState(ctx)).draft).toBeTruthy();
  });

  it("is refused when not signed in", async () => {
    const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    expect((await anon.rpc("delete_my_cv_and_profile")).error).toBeTruthy();
  });
});
