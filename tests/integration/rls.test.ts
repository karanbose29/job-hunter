/**
 * Runs against LOCAL Supabase only (npx supabase start). Creates two synthetic
 * users with the local secret key, then acts as each user with the public key,
 * exactly as the app does.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { deleteAccount, exportAll, getDeletionState } from "@/lib/services/account";
import { addJob, addNote, answerConfirmation, deleteJob, listAwaitingConfirmation, listBoard, listStage, listTimeline, markFollowedUp, needsConfirmation, recordExternalOpen, moveStage, reopen, setInterviewRound, updateJob } from "@/lib/services/applications";
import { approveDocument, createHandoffRequest, importExternalResult, latestAssessment, listDocuments, renderDocumentText, runAssessment, setDocumentUsed, type DocumentVersion } from "@/lib/services/documents";
import { approveDraft, getAccount, saveDraft, startManualDraft, uploadCv } from "@/lib/services/profile";
import { extractCvText } from "@/lib/cv/parse";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";

function env() {
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
const E = env();
const URL_ = E.NEXT_PUBLIC_SUPABASE_URL;
if (!URL_?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");

const adminClient = () => createClient(URL_, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });

async function makeUser(): Promise<{ client: SupabaseClient; userId: string }> {
  const admin = createClient(URL_, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = createClient(URL_, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  return { client, userId: data.user.id };
}

let A: { client: SupabaseClient; userId: string };
let B: { client: SupabaseClient; userId: string };
const ctxA = () => ({ supabase: A.client, userId: A.userId });
/** Upload a real CV through the app's upload path; returns its storage path. */
async function storeCv(ctx: { supabase: SupabaseClient; userId: string }, fixture = "fixtures/synthetic-cv.txt") {
  await uploadCv(ctx, new File([readFileSync(fixture)], fixture.split("/").pop()!));
  const rows = (await ctx.supabase.from("cv_documents").select("storage_path").order("created_at", { ascending: false }).limit(1)).data!;
  return rows[0].storage_path as string;
}

beforeAll(async () => {
  A = await makeUser();
  B = await makeUser();
});

describe("tenant isolation", () => {
  it("user B cannot read, change or delete user A's records", async () => {
    const { job, application } = await addJob(ctxA(), { title: "PM", company: "Acme", description: "x" });
    const read = await B.client.from("jobs").select("*").eq("id", job.id);
    expect(read.data).toEqual([]);
    const upd = await B.client.from("applications").update({ stage: "offer" }).eq("id", application.id).select();
    expect(upd.data).toEqual([]);
    const del = await B.client.from("jobs").delete().eq("id", job.id).select();
    expect(del.data).toEqual([]);
    const still = await A.client.from("applications").select("stage").eq("id", application.id).single();
    expect(still.data?.stage).toBe("saved");
  });

  it("user B cannot attach rows to user A's job, even with their own user_id", async () => {
    const { job, application } = await addJob(ctxA(), { title: "PM2", company: "Acme", description: "x" });
    const note = await B.client.from("notes").insert({ user_id: B.userId, application_id: application.id, body: "hi" });
    expect(note.error).toBeTruthy();
    const app = await B.client.from("applications").insert({ user_id: B.userId, job_id: job.id });
    expect(app.error).toBeTruthy();
    const spoof = await B.client.from("jobs").insert({ user_id: A.userId, title: "x", company: "y" });
    expect(spoof.error).toBeTruthy();
  });

  it("user B cannot read user A's CV files", async () => {
    const path = await storeCv(ctxA());
    const dl = await B.client.storage.from("cvs").download(path);
    expect(dl.data).toBeNull();
    const intoA = await B.client.storage.from("cvs").upload(`${A.userId}/evil.pdf`, readFileSync("fixtures/synthetic-cv.pdf"), { contentType: "application/pdf" });
    expect(intoA.error).toBeTruthy();
  });

  it("anonymous visitors see nothing", async () => {
    const anon = createClient(URL_, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    for (const t of ["jobs", "applications", "profile_versions", "cv_documents", "accounts"]) {
      const r = await anon.from(t).select("*");
      expect(r.data ?? []).toEqual([]);
    }
  });

  it("signed-in users can read every app table (live projects do not grant this by default)", async () => {
    const tables = ["accounts", "application_events", "applications", "assessments", "cv_documents", "document_versions", "jobs", "notes", "profile_versions"];
    for (const t of tables) {
      const r = await A.client.from(t).select("*").limit(1);
      expect(r.error, t).toBeNull();
    }
    const anon = createClient(URL_, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    for (const t of tables) expect((await anon.from(t).select("*").limit(1)).error, t).toBeTruthy();
  });
});

describe("external application flow", () => {
  it("opening the employer site keeps the card in Preparing", async () => {
    const { application } = await addJob(ctxA(), { title: "PM3", company: "Acme", description: "x" });
    await recordExternalOpen(ctxA(), application.id, "https://careers.example.com/1");
    await recordExternalOpen(ctxA(), application.id, "https://careers.example.com/1");
    const row = (await A.client.from("applications").select("*").eq("id", application.id).single()).data;
    expect(row.stage).toBe("preparing");
    expect(row.awaiting_confirmation).toBe(true);
    expect(row.applied_at).toBeNull();
    const events = (await A.client.from("application_events").select("kind").eq("application_id", application.id)).data!;
    expect(events.filter((e) => e.kind === "employer_site_opened")).toHaveLength(1);
  });

  it("confirming submission moves to Applied exactly once", async () => {
    const { application } = await addJob(ctxA(), { title: "PM4", company: "Acme", description: "x" });
    await recordExternalOpen(ctxA(), application.id, "https://careers.example.com/2");
    await Promise.all([
      answerConfirmation(ctxA(), application.id, "submitted"),
      answerConfirmation(ctxA(), application.id, "submitted"),
    ]);
    await answerConfirmation(ctxA(), application.id, "submitted");
    const row = (await A.client.from("applications").select("*").eq("id", application.id).single()).data;
    expect(row.stage).toBe("applied");
    expect(row.applied_provenance).toBe("candidate_confirmed");
    expect(row.awaiting_confirmation).toBe(false);
    const events = (await A.client.from("application_events").select("kind").eq("application_id", application.id)).data!;
    expect(events.filter((e) => e.kind === "submission_confirmed")).toHaveLength(1);
  });

  it("'didn't apply' leaves the card in Preparing", async () => {
    const { application } = await addJob(ctxA(), { title: "PM5", company: "Acme", description: "x" });
    await recordExternalOpen(ctxA(), application.id, "https://careers.example.com/3");
    await answerConfirmation(ctxA(), application.id, "did_not_apply");
    const row = (await A.client.from("applications").select("*").eq("id", application.id).single()).data;
    expect(row.stage).toBe("preparing");
    expect(row.awaiting_confirmation).toBe(false);
  });

  it("rejects unsafe employer links and closing without an outcome", async () => {
    const { application } = await addJob(ctxA(), { title: "PM6", company: "Acme", description: "x" });
    await expect(recordExternalOpen(ctxA(), application.id, "javascript:alert(1)")).rejects.toThrow();
    await expect(moveStage(ctxA(), application.id, "closed", "")).rejects.toThrow(/how this application ended/);
    await expect(A.client.rpc("move_application", { p_application_id: application.id, p_stage: "closed", p_outcome: "lost", p_note: null })).resolves.toMatchObject({ error: { message: expect.stringMatching(/outcome/) } });
    const moved = await moveStage(ctxA(), application.id, "closed", "withdrawn");
    expect(moved).toMatchObject({ stage: "closed", close_outcome: "withdrawn", closed_reason: null });
  });
});

describe("profile and trial", () => {
  it("does not let a new user set their own trial start", async () => {
    const U = await makeUser();
    const r = await U.client.from("accounts").update({ trial_started_at: "2099-01-01T00:00:00Z" }).eq("user_id", U.userId).select();
    expect(r.data ?? []).toEqual([]);
    expect((await U.client.from("accounts").select("trial_started_at").single()).data!.trial_started_at).toBeNull();
  });

  it("approves once, keeps approved versions immutable and starts the trial once", async () => {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    await startManualDraft(ctx);
    const data = profileDataSchema.parse({ full_name: "Test Person", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "Analyst, Example Co" }] });
    await saveDraft(ctx, data, preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    const first = (await U.client.from("accounts").select("trial_started_at").single()).data!.trial_started_at;
    expect(first).toBeTruthy();

    const approved = (await U.client.from("profile_versions").select("id").eq("status", "approved").single()).data!;
    const tamper = await U.client.from("profile_versions").update({ data: { ...data, full_name: "Changed" } }).eq("id", approved.id);
    expect(tamper.error).toBeTruthy();

    await startManualDraft(ctx);
    await saveDraft(ctx, data, preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    const second = (await U.client.from("accounts").select("trial_started_at").single()).data!.trial_started_at;
    expect(second).toBe(first);
    const reset = await U.client.from("accounts").update({ trial_started_at: "2099-01-01T00:00:00Z" }).eq("user_id", U.userId).select();
    expect(reset.data ?? []).toEqual([]);
    const after = (await U.client.from("accounts").select("trial_started_at").single()).data!.trial_started_at;
    expect(after).toBe(first);
  });
});

describe("editing and deleting jobs", () => {
  async function userWithProfile() {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "Test Person", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "Analyst using SQL" }] }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    return { U, ctx };
  }

  it("updates the job, follows the link, logs the edit and clears a stale fit check", async () => {
    const { U, ctx } = await userWithProfile();
    const { job, application } = await addJob(ctx, { title: "PM", company: "Acme", description: "Needs SQL", source_url: "https://example.com/a" });
    await runAssessment(ctx, job.id);
    expect((await U.client.from("assessments").select("id").eq("job_id", job.id)).data).toHaveLength(1);

    const same = await updateJob(ctx, job.id, { title: "PM", company: "Acme", description: "Needs SQL", source_url: "https://example.com/a" });
    expect(same.changed).toEqual([]);

    const res = await updateJob(ctx, job.id, { title: "Senior PM", company: "Acme", description: "Needs SQL and Python", source_url: "https://example.com/b" });
    expect(res.changed.sort()).toEqual(["description", "source_url", "title"]);
    expect(res.job.title).toBe("Senior PM");
    expect((await U.client.from("applications").select("employer_url").eq("id", application.id).single()).data!.employer_url).toBe("https://example.com/b");
    expect((await U.client.from("assessments").select("id").eq("job_id", job.id)).data).toEqual([]);
    const events = (await U.client.from("application_events").select("kind, detail").eq("application_id", application.id)).data!;
    expect(events.find((e) => e.kind === "job_edited")?.detail).toEqual({ fields: ["title", "source_url", "description"] });
  });

  it("rejects bad input and other users' jobs", async () => {
    const { job } = await addJob(ctxA(), { title: "PM", company: "Acme", description: "x" });
    await expect(updateJob(ctxA(), job.id, { title: "", company: "Acme" })).rejects.toThrow("Add the job title.");
    await expect(updateJob(ctxA(), job.id, { title: "PM", company: "Acme", source_url: "javascript:alert(1)" })).rejects.toThrow();
    const ctxB = { supabase: B.client, userId: B.userId };
    await expect(updateJob(ctxB, job.id, { title: "Hacked", company: "Acme" })).rejects.toThrow("not found");
    await expect(deleteJob(ctxB, job.id)).rejects.toThrow("not found");
    expect((await A.client.from("jobs").select("title").eq("id", job.id).single()).data!.title).toBe("PM");
  });

  it("deleting a job removes its card, timeline, notes and fit check", async () => {
    const { U, ctx } = await userWithProfile();
    const { job, application } = await addJob(ctx, { title: "PM", company: "Acme", description: "Needs SQL" });
    await addNote(ctx, application.id, "Spoke to recruiter");
    await runAssessment(ctx, job.id);
    await deleteJob(ctx, job.id);
    for (const [table, col, id] of [["jobs", "id", job.id], ["applications", "id", application.id], ["application_events", "application_id", application.id], ["notes", "application_id", application.id], ["assessments", "job_id", job.id]] as const) {
      expect((await U.client.from(table).select("id").eq(col, id)).data, table).toEqual([]);
    }
    await expect(deleteJob(ctx, job.id)).rejects.toThrow("not found");
  });
});

describe("audit fixes: provenance and truthfulness", () => {
  async function setup() {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "Test Person", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "Prepared weekly SQL reports for the sales team" }] }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    const pv = (await U.client.from("profile_versions").select("id").eq("status", "approved").single()).data!.id as string;
    const { job, application } = await addJob(ctx, { title: "Analyst", company: "Acme", location: "Bengaluru", description: "Needs SQL reporting" });
    const body = { suggestions: [{ original: "Prepared weekly SQL reports for the sales team", proposed: "Prepared weekly SQL reports for sales", fact_ids: ["F1"] }], cover_letter: { text: "I prepared weekly SQL reports for the sales team.", fact_ids: ["F1"] } };
    const reply = (requestId: string) => JSON.stringify({ request_id: requestId, ...body });
    /** Create a saved request, then import a reply that names it. */
    const importFresh = async () => importExternalResult(ctx, job.id, reply((await createHandoffRequest(ctx, job.id, ["F1"], false)).request.id), "claude");
    const docs = async () => (await U.client.from("document_versions").select("*").order("kind")).data as DocumentVersion[];
    return { U, ctx, job, application, body, reply, importFresh, docs, pv };
  }

  it("JH-02: an edited cover letter is re-checked before it can be approved", async () => {
    const { ctx, importFresh, docs } = await setup();
    await importFresh();
    const letter = (await docs()).find((d) => d.kind === "cover_letter")!;
    const edited = "I managed 500 people and earned a PhD.";
    expect(await approveDocument(ctx, letter.id, [], edited)).toBe("needs_review");
    const saved = (await docs()).find((d) => d.id === letter.id)!;
    expect(saved.status).toBe("draft");
    const content = saved.content as { text: string; checks: { message: string }[] };
    expect(content.text).toBe(edited);
    expect(content.checks.map((c) => c.message).join(" ")).toMatch(/500.*|phd/i);
    // Approving again, having seen the checks, stores them with exactly that text.
    expect(await approveDocument(ctx, letter.id, [], edited)).toBe("approved");
    const approved = (await docs()).find((d) => d.id === letter.id)!;
    expect(approved.status).toBe("approved");
    expect((approved.content as { checks: unknown[] }).checks.length).toBeGreaterThan(0);
  });

  it("JH-01: confirming a submission labels no documents; marking one labels only that one", async () => {
    const { ctx, application, importFresh, docs } = await setup();
    await importFresh();
    for (const d of await docs()) await approveDocument(ctx, d.id, [0]);
    await recordExternalOpen(ctx, application.id, "https://example.com/apply");
    await answerConfirmation(ctx, application.id, "submitted");
    expect((await docs()).map((d) => d.usage_label)).toEqual(["prepared", "prepared"]);
    const [letter] = await docs();
    await setDocumentUsed(ctx, letter.id, true);
    expect((await docs()).map((d) => [d.kind, d.usage_label])).toEqual([["cover_letter", "submitted"], ["cv_wording", "prepared"]]);
    // A newer draft prepared later is not relabelled by answering again.
    await importFresh();
    await answerConfirmation(ctx, application.id, "submitted");
    expect((await docs()).filter((d) => d.usage_label === "submitted")).toHaveLength(1);
  });

  it("JH-06: editing location clears the fit check; exports keep the job as it was", async () => {
    const { U, ctx, job, importFresh, docs } = await setup();
    await runAssessment(ctx, job.id);
    await importFresh();
    const letter = (await docs()).find((d) => d.kind === "cover_letter")!;
    await approveDocument(ctx, letter.id, []);
    await updateJob(ctx, job.id, { title: "Senior Analyst", company: "Other Co", location: "Mumbai", description: "Needs SQL reporting" });
    expect((await U.client.from("assessments").select("id").eq("job_id", job.id)).data).toEqual([]);
    const approved = (await docs()).find((d) => d.id === letter.id)!;
    expect(renderDocumentText(approved, "Senior Analyst", "Other Co")).toMatch(/^Cover letter for Analyst at Acme/);
  });
});

describe("audit fixes: export, deletion and upload limits", () => {

  it("JH-08: export includes every row past the 1,000-row cap, and links to original CV files", async () => {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    const { application } = await addJob(ctx, { title: "PM", company: "Acme" });
    for (let i = 0; i < 1100; i += 275) {
      const rows = Array.from({ length: 275 }, (_, k) => ({ user_id: U.userId, application_id: application.id, body: `note ${i + k}` }));
      expect((await U.client.from("notes").insert(rows)).error).toBeNull();
    }
    await storeCv(ctx);
    const out = await exportAll(ctx) as { notes: unknown[]; cv_files: { path: string; download_url: string }[] };
    expect(out.notes).toHaveLength(1100);
    expect(out.cv_files).toHaveLength(1);
    const res = await fetch(out.cv_files[0].download_url);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Lumen Payments");
  });

  it("JH-09: the database refuses to delete an account while files remain; the app removes files first", async () => {
    const U = await makeUser();
    await storeCv({ supabase: U.client, userId: U.userId });
    const direct = await U.client.rpc("delete_my_account");
    expect(direct.error?.message).toMatch(/remove CV files/);
    expect((await adminClient().auth.admin.getUserById(U.userId)).data.user).toBeTruthy();
    await deleteAccount({ supabase: U.client, userId: U.userId });
    expect((await adminClient().auth.admin.getUserById(U.userId)).data.user).toBeNull();
    expect((await adminClient().storage.from("cvs").list(U.userId)).data).toEqual([]);
  });

});

describe("audit fixes: integrity (JH-12 to JH-14)", () => {
  async function user() {
    const U = await makeUser();
    return { U, ctx: { supabase: U.client, userId: U.userId } };
  }
  async function withProfile() {
    const { U, ctx } = await user();
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "T", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "SQL reports" }] }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    return { U, ctx };
  }

  it("JH-12: a retried add-job with the same request id adds one job, one card and one event", async () => {
    const { U, ctx } = await user();
    const rid = randomUUID();
    const results = await Promise.all([1, 2, 3].map(() => addJob(ctx, { title: "PM", company: "Acme" }, rid)));
    expect(new Set(results.map((r) => r.job.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect((await U.client.from("jobs").select("id")).data).toHaveLength(1);
    expect((await U.client.from("application_events").select("id")).data).toHaveLength(1);
    // A different posting with the same title and company is still its own job.
    await addJob(ctx, { title: "PM", company: "Acme" }, randomUUID());
    expect((await U.client.from("jobs").select("id")).data).toHaveLength(2);
  });

  it("JH-12: concurrent employer-site opens log the first visit once; concurrent drafts leave one draft", async () => {
    const { U, ctx } = await user();
    const { application } = await addJob(ctx, { title: "PM", company: "Acme" });
    await Promise.all([1, 2, 3, 4, 5].map(() => recordExternalOpen(ctx, application.id, "https://example.com/a")));
    expect((await U.client.from("application_events").select("id").eq("kind", "employer_site_opened")).data).toHaveLength(1);
    await Promise.all([1, 2, 3].map(() => startManualDraft(ctx).catch(() => null)));
    await Promise.all([1, 2, 3].map(() => U.client.rpc("replace_profile_draft", { p_data: {}, p_preferences: {}, p_warnings: [], p_source_cv_id: null })));
    expect((await U.client.from("profile_versions").select("id").eq("status", "draft")).data).toHaveLength(1);
  });

  it("JH-13: moving an applied card back clears the evidence, so a later confirmation counts", async () => {
    const { U, ctx } = await user();
    const { application } = await addJob(ctx, { title: "PM", company: "Acme" });
    await moveStage(ctx, application.id, "applied");
    const card = async () => (await U.client.from("applications").select("*").eq("id", application.id).single()).data!;
    expect((await card()).applied_provenance).toBe("manual_move");
    // A manual "Applied" is upgraded when the candidate later confirms.
    await answerConfirmation(ctx, application.id, "submitted");
    expect((await card()).applied_provenance).toBe("candidate_confirmed");
    // Moving back is a correction.
    await moveStage(ctx, application.id, "preparing");
    expect((await card()).applied_at).toBeNull();
    expect((await U.client.from("application_events").select("kind").eq("kind", "submission_retracted")).data).toHaveLength(1);
    await recordExternalOpen(ctx, application.id, "https://example.com/a");
    expect((await card()).awaiting_confirmation).toBe(true);
    await answerConfirmation(ctx, application.id, "still_working");
    // R5: "Still working" snoozes the question; it does not withdraw it.
    expect((await card()).awaiting_confirmation).toBe(true);
    expect((await card()).confirm_snoozed_until).not.toBeNull();
    await recordExternalOpen(ctx, application.id, "https://example.com/a");
    expect((await card()).confirm_snoozed_until).toBeNull();
    await answerConfirmation(ctx, application.id, "submitted");
    const c = await card();
    expect([c.stage, c.applied_provenance]).toEqual(["applied", "candidate_confirmed"]);
  });

  it("JH-14: approved documents are frozen except their use label; history is append-only; approved profiles stay", async () => {
    const { U, ctx } = await withProfile();
    const { job, application } = await addJob(ctx, { title: "PM", company: "Acme", description: "SQL" });
    const req = (await createHandoffRequest(ctx, job.id, ["F1"], false)).request;
    await importExternalResult(ctx, job.id, JSON.stringify({ request_id: req.id, cover_letter: { text: "I wrote SQL reports (F1).", fact_ids: ["F1"] } }), "");
    // Our fact ids never reach the saved wording.
    const saved = (await listDocuments(ctx, job.id)).rows.find((x) => x.kind === "cover_letter")!;
    expect((saved.content as { text: string }).text).toBe("I wrote SQL reports.");
    const doc = (await U.client.from("document_versions").select("id").single()).data!;
    await approveDocument(ctx, doc.id, []);
    expect((await U.client.from("document_versions").update({ content: { text: "Changed", fact_ids: [], checks: [] } }).eq("id", doc.id)).error?.message).toMatch(/cannot be changed/);
    expect((await U.client.from("document_versions").update({ usage_label: "submitted" }).eq("id", doc.id)).error).toBeNull();

    const ev = (await U.client.from("application_events").select("id, kind").eq("application_id", application.id).single()).data!;
    await U.client.from("application_events").update({ kind: "submission_confirmed" }).eq("id", ev.id);
    await U.client.from("application_events").delete().eq("id", ev.id);
    expect((await U.client.from("application_events").select("kind").eq("id", ev.id).single()).data!.kind).toBe("created");

    const pv = req.profile_version_id;
    await U.client.from("profile_versions").delete().eq("id", pv);
    expect((await U.client.from("profile_versions").select("id").eq("id", pv)).data).toHaveLength(1);
    // Deleting the whole account still removes everything.
    await deleteAccount(ctx);
    expect((await adminClient().from("profile_versions").select("id").eq("user_id", U.userId)).data).toEqual([]);
  });

  it("JH-14: a profile cannot point at another user's CV", async () => {
    const other = await user();
    await storeCv(other.ctx);
    const cv = (await other.U.client.from("cv_documents").select("id").single()).data!;
    const { U } = await user();
    const res = await U.client.rpc("replace_profile_draft", { p_data: {}, p_preferences: {}, p_warnings: [], p_source_cv_id: cv.id });
    expect(res.error?.message).toMatch(/not owned/);
  });
});

describe("CV formats", () => {
  it("stores and reads .doc, .odt, .rtf and .txt CVs, and refuses Apple Pages and images", async () => {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    for (const ext of ["doc", "odt", "rtf", "txt"]) {
      const file = new File([readFileSync(`fixtures/synthetic-cv.${ext}`)], `My CV.${ext}`);
      const out = await uploadCv(ctx, file);
      expect(out.status, ext).toBe("parsed");
    }
    const rows = await U.client.from("cv_documents").select("storage_path, mime_type, parse_status");
    expect(rows.data?.map((r) => r.storage_path.split(".").pop()).sort()).toEqual(["doc", "odt", "rtf", "txt"]);
    expect(rows.data?.every((r) => r.parse_status === "parsed")).toBe(true);

    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], "scan.png");
    await expect(uploadCv(ctx, png)).rejects.toThrow(/Apple Pages and image files are not supported/);
  });
});

describe("R1: saved handoff requests", () => {
  const FACTS = [
    { id: "F1", kind: "experience", text: "Prepared weekly SQL reports for the sales team" },
    { id: "F2", kind: "experience", text: "Built a Tableau dashboard for finance" },
  ];
  async function setup() {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "Test Person", skills: ["SQL"], facts: FACTS }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    const { job } = await addJob(ctx, { title: "Analyst", company: "Acme", location: "Bengaluru", description: "Needs \"SQL\"\nand dashboards\tin ₹ budgets" });
    const reply = (requestId: string | undefined, factIds = ["F1"]) => JSON.stringify({
      ...(requestId ? { request_id: requestId } : {}),
      cover_letter: { text: "I prepared weekly SQL reports for the sales team.", fact_ids: factIds },
    });
    const docs = async () => (await U.client.from("document_versions").select("*")).data as DocumentVersion[];
    return { U, ctx, job, reply, docs };
  }

  it("records exactly what was shared, and only the database function can write requests", async () => {
    const { U, ctx, job } = await setup();
    const { request, text } = await createHandoffRequest(ctx, job.id, ["F2"], false);
    expect(request.facts).toEqual([FACTS[1]]);
    expect(request.job_snapshot).toEqual({ title: "Analyst", company: "Acme", location: "Bengaluru", description: job.description });
    expect(request.profile_header.full_name).toBeNull();
    expect(request.inputs_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(text).toContain(`REQUEST ID: ${request.id}`);
    expect(text).toContain("F2 [experience]");
    expect(text).not.toContain("F1 [");
    expect(text).not.toContain("Test Person");
    expect((await createHandoffRequest(ctx, job.id, ["F1"], true)).text).toContain("Name: Test Person");

    // No direct writes: insert, update and delete are refused or change nothing.
    expect((await U.client.from("handoff_requests").insert({ user_id: U.userId, job_id: job.id, profile_version_id: request.profile_version_id, package_version: "x", job_snapshot: {}, profile_header: {}, facts: [], include_contact: false, inputs_sha256: "x" })).error).toBeTruthy();
    await U.client.from("handoff_requests").update({ facts: [{ id: "F9", kind: "experience", text: "Invented" }] }).eq("id", request.id);
    await U.client.from("handoff_requests").delete().eq("id", request.id);
    const stored = (await U.client.from("handoff_requests").select("facts").eq("id", request.id).single()).data!;
    expect(stored.facts).toEqual([FACTS[1]]);

    await expect(createHandoffRequest(ctx, job.id, ["F7"], false)).rejects.toThrow(/no longer in your profile/);
    await expect(createHandoffRequest(ctx, job.id, [], false)).rejects.toThrow(/at least one fact/);
  });

  it("two tabs: each reply binds to its own request and its own shared facts", async () => {
    const { ctx, job, reply, docs } = await setup();
    const [a, b] = await Promise.all([createHandoffRequest(ctx, job.id, ["F1"], false), createHandoffRequest(ctx, job.id, ["F1", "F2"], false)]);
    expect(a.request.id).not.toBe(b.request.id);
    expect(await importExternalResult(ctx, job.id, reply(a.request.id, ["F2"]), "")).toBe("imported");
    expect(await importExternalResult(ctx, job.id, reply(b.request.id, ["F2"]), "")).toBe("imported");
    const byRequest = new Map((await docs()).map((d) => [d.handoff_request_id, d]));
    const fromA = byRequest.get(a.request.id)!.content as { checks: { message: string }[]; binding: { shared_fact_ids: string[]; request_id: string } };
    const fromB = byRequest.get(b.request.id)!.content as { checks: { message: string }[]; binding: { shared_fact_ids: string[] } };
    // F2 was not shared in request A, so citing it there is blocked; in B it is fine.
    expect(fromA.checks.map((c) => c.message).join(" ")).toMatch(/not shared: F2/);
    expect(fromB.checks.map((c) => c.message).join(" ")).not.toMatch(/not shared/);
    expect(fromA.binding).toMatchObject({ shared_fact_ids: ["F1"], request_id: a.request.id });
    expect(fromB.binding.shared_fact_ids).toEqual(["F1", "F2"]);
  });

  it("leaves out lines the AI did not reword, and refuses a reply with nothing else in it", async () => {
    const { ctx, job, docs } = await setup();
    const same = { original: "", proposed: FACTS[0].text.toUpperCase() + ".", fact_ids: ["F1"] };
    const changed = { original: FACTS[1].text, proposed: "Reworded: " + FACTS[1].text, fact_ids: ["F2"] };
    const send = async (suggestions: object[]) => {
      const { request } = await createHandoffRequest(ctx, job.id, ["F1", "F2"], false);
      return importExternalResult(ctx, job.id, JSON.stringify({ request_id: request.id, suggestions }), "");
    };
    await expect(send([same])).rejects.toThrow(/leaves your wording as it is/);
    expect(await docs()).toEqual([]);
    expect(await send([same, changed])).toBe("imported");
    const [doc] = await docs();
    expect((doc.content as { items: { proposed: string }[] }).items.map((i) => i.proposed)).toEqual([changed.proposed]);
  });

  it("an old reply is refused after the profile changes, even from a refreshed page", async () => {
    const { ctx, job, reply, docs } = await setup();
    const old = await createHandoffRequest(ctx, job.id, ["F1"], false);
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "Test Person", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "Led a team of 40 analysts" }] }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    // The page is refreshed and now shows the new profile; the reply still names the old request.
    await expect(importExternalResult(ctx, job.id, reply(old.request.id), "")).rejects.toThrow(/profile changed/);
    expect(await docs()).toEqual([]);
    const fresh = await createHandoffRequest(ctx, job.id, ["F1"], false);
    expect(fresh.request.facts[0].text).toBe("Led a team of 40 analysts");
    expect(await importExternalResult(ctx, job.id, reply(fresh.request.id), "")).toBe("imported");
  });

  it("an old reply is refused after the job is edited", async () => {
    const { ctx, job, reply } = await setup();
    const old = await createHandoffRequest(ctx, job.id, ["F1"], false);
    await updateJob(ctx, job.id, { title: "Analyst", company: "Acme", location: "Bengaluru", description: "Different description" });
    await expect(importExternalResult(ctx, job.id, reply(old.request.id), "")).rejects.toThrow(/job was edited/);
  });

  it("refuses a reply with no request id, another user's request, or a request for another job", async () => {
    const { ctx, job, reply } = await setup();
    await expect(importExternalResult(ctx, job.id, reply(undefined), "")).rejects.toThrow(/no request_id/);
    await expect(importExternalResult(ctx, job.id, reply(randomUUID()), "")).rejects.toThrow(/not found in your account/);

    const other = await setup();
    const theirs = await createHandoffRequest(other.ctx, other.job.id, ["F1"], false);
    await expect(importExternalResult(ctx, job.id, reply(theirs.request.id), "")).rejects.toThrow(/not found in your account/);

    const { job: second } = await addJob(ctx, { title: "Designer", company: "Beta", description: "Figma" });
    const forSecond = await createHandoffRequest(ctx, second.id, ["F1"], false);
    await expect(importExternalResult(ctx, job.id, reply(forSecond.request.id), "")).rejects.toThrow(/different job \(Designer at Beta\)/);
  });

  it("importing the same reply again, even at the same time, creates no duplicates", async () => {
    const { ctx, job, reply, docs } = await setup();
    const { request } = await createHandoffRequest(ctx, job.id, ["F1"], false);
    const outcomes = await Promise.all([1, 2, 3].map(() => importExternalResult(ctx, job.id, reply(request.id), "")));
    expect(outcomes.filter((o) => o === "imported")).toHaveLength(1);
    expect(await importExternalResult(ctx, job.id, reply(request.id), "")).toBe("already_imported");
    expect(await docs()).toHaveLength(1);
  });

  it("a document cannot claim a request for another job or profile", async () => {
    const { U, ctx, job } = await setup();
    const { request } = await createHandoffRequest(ctx, job.id, ["F1"], false);
    const { job: second } = await addJob(ctx, { title: "Designer", company: "Beta", description: "Figma" });
    const forged = await U.client.from("document_versions").insert({
      user_id: U.userId, job_id: second.id, profile_version_id: request.profile_version_id, kind: "cover_letter",
      content: { text: "x", fact_ids: [], checks: [] }, origin: "external_ai", handoff_request_id: request.id,
    });
    expect(forged.error?.message).toMatch(/does not match/);
  });
});

describe("R1: requests in export and deletion", () => {
  it("export includes saved requests and account deletion removes them", async () => {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "T", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "SQL reports" }] }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    const { job } = await addJob(ctx, { title: "PM", company: "Acme", description: "SQL" });
    const { request } = await createHandoffRequest(ctx, job.id, ["F1"], false);
    const out = await exportAll(ctx) as { handoff_requests: { id: string }[] };
    expect(out.handoff_requests.map((r) => r.id)).toEqual([request.id]);
    await deleteAccount(ctx);
    expect((await adminClient().from("handoff_requests").select("id").eq("user_id", U.userId)).data).toEqual([]);
  });
});

describe("R2: upload failures and limits", () => {
  const corruptPdf = () => new File([new TextEncoder().encode("%PDF-1.4 this is not really a PDF")], "broken.pdf");
  const textFile = (body = readFileSync("fixtures/synthetic-cv.txt", "utf8")) => new File([body], "cv.txt");
  async function fresh() {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    const state = async () => ({
      files: ((await adminClient().storage.from("cvs").list(U.userId)).data ?? []).map((f) => f.name),
      records: ((await adminClient().from("cv_documents").select("id").eq("user_id", U.userId)).data ?? []).length,
      attempts: ((await adminClient().from("cv_upload_attempts").select("status").eq("user_id", U.userId).order("created_at")).data ?? []).map((a) => a.status),
    });
    return { U, ctx, state };
  }

  it("a corrupt PDF and a Word file with macros are not stored; a readable file with no text is kept", async () => {
    const { ctx, state } = await fresh();
    await expect(uploadCv(ctx, corruptPdf())).rejects.toThrow(/could not read this file, so it was not saved/);
    const { zipSync, strToU8 } = await import("fflate");
    const macro = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8("<w:document/>"), "word/vbaProject.bin": strToU8("x") });
    await expect(uploadCv(ctx, new File([macro], "cv.docx"))).rejects.toThrow(/macros/);
    expect(await state()).toEqual({ files: [], records: 0, attempts: ["failed", "rejected"] });

    const out = await uploadCv(ctx, textFile("Name only"));
    expect(out.status).toBe("no_text");
    expect(out.message).toMatch(/We kept your file/);
    const after = await state();
    expect([after.files.length, after.records, after.attempts]).toEqual([1, 1, ["failed", "rejected", "stored"]]);
  });

  it("rejected attempts count: after ten failed parses the eleventh upload is refused before parsing", async () => {
    const { ctx, state } = await fresh();
    for (let i = 0; i < 10; i++) await expect(uploadCv(ctx, corruptPdf())).rejects.toThrow(/not saved/);
    await expect(uploadCv(ctx, textFile())).rejects.toThrow(/wait an hour/);
    const s = await state();
    expect(s.attempts).toHaveLength(10);
    expect(s.files).toEqual([]);
  });

  it("the file cap holds under parallel uploads", async () => {
    const { U, ctx, state } = await fresh();
    // 28 files already stored (seeded directly, as service role).
    for (let i = 0; i < 28; i++) {
      expect((await adminClient().storage.from("cvs").upload(`${U.userId}/seed-${i}.txt`, `seed ${i}`, { contentType: "text/plain" })).error).toBeNull();
      expect((await adminClient().from("cv_documents").insert({ user_id: U.userId, storage_path: `${U.userId}/seed-${i}.txt`, filename: "s.txt", mime_type: "text/plain", size_bytes: 6, parse_status: "no_text" })).error).toBeNull();
    }
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map(() => uploadCv(ctx, textFile())));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    for (const r of results.filter((r) => r.status === "rejected")) expect(String((r as PromiseRejectedResult).reason)).toMatch(/maximum of 30/);
    expect((await state()).files).toHaveLength(30);
  });

  it("the total storage cap counts stored bytes", async () => {
    const { U, ctx } = await fresh();
    const big = new Uint8Array(5 * 1024 * 1024).fill(97);
    for (let i = 0; i < 10; i++) {
      expect((await adminClient().storage.from("cvs").upload(`${U.userId}/big-${i}.txt`, big, { contentType: "text/plain" })).error).toBeNull();
      expect((await adminClient().from("cv_documents").insert({ user_id: U.userId, storage_path: `${U.userId}/big-${i}.txt`, filename: "b.txt", mime_type: "text/plain", size_bytes: big.length, parse_status: "no_text" })).error).toBeNull();
    }
    await expect(uploadCv(ctx, textFile())).rejects.toThrow(/storage allowance/);
  });

  it("users cannot skip admission: no direct file writes, CV records or ledger edits", async () => {
    const { U, ctx, state } = await fresh();
    const direct = await U.client.storage.from("cvs").upload(`${U.userId}/${randomUUID()}.pdf`, readFileSync("fixtures/synthetic-cv.pdf"), { contentType: "application/pdf" });
    expect(direct.error).toBeTruthy();
    expect((await U.client.from("cv_documents").insert({ user_id: U.userId, storage_path: `${U.userId}/x.pdf`, filename: "x", mime_type: "application/pdf", size_bytes: 1, parse_status: "parsed" })).error).toBeTruthy();
    await uploadCv(ctx, corruptPdf()).catch(() => undefined);
    const [attempt] = (await U.client.from("cv_upload_attempts").select("id")).data!;
    expect((await U.client.from("cv_upload_attempts").insert({ user_id: U.userId, path: `${U.userId}/y.pdf`, bytes: 1 })).error).toBeTruthy();
    await U.client.from("cv_upload_attempts").update({ created_at: "2000-01-01" }).eq("id", attempt.id);
    await U.client.from("cv_upload_attempts").delete().eq("id", attempt.id);
    expect((await state()).attempts).toEqual(["failed"]);
    // A closed attempt's path cannot be written to afterwards.
    const closed = (await adminClient().from("cv_upload_attempts").select("path").eq("id", attempt.id).single()).data!.path as string;
    expect((await U.client.storage.from("cvs").upload(closed, "x", { contentType: "text/plain" })).error).toBeTruthy();
  });

  it("if recording fails the file is removed; if that removal also fails, the next upload removes it", async () => {
    const { U, ctx, state } = await fresh();
    let failRemove = false;
    const failing = new Proxy(U.client, {
      get(target, prop) {
        if (prop === "rpc") {
          return (name: string, args: Record<string, unknown>) =>
            name === "complete_cv_upload" ? Promise.resolve({ data: null, error: { message: "injected failure" } }) : target.rpc(name, args);
        }
        if (prop === "storage") {
          return { from: (b: string) => {
            const bucket = target.storage.from(b);
            return new Proxy(bucket, { get: (t, p) => (p === "remove" && failRemove ? async () => ({ data: null, error: { message: "injected remove failure" } }) : (t as never)[p as never] && ((t as never)[p as never] as (...a: unknown[]) => unknown).bind(t)) });
          } };
        }
        const v = (target as never)[prop as never] as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    }) as SupabaseClient;
    const broken = { supabase: failing, userId: U.userId };

    await expect(uploadCv(broken, textFile())).rejects.toThrow(/record CV/);
    expect(await state()).toEqual({ files: [], records: 0, attempts: ["failed"] });

    failRemove = true;
    await expect(uploadCv(broken, textFile())).rejects.toThrow(/record CV/);
    expect((await state()).files).toHaveLength(1); // left behind, with no record and a closed reservation

    await uploadCv(ctx, textFile());
    const after = await state();
    expect(after.files).toHaveLength(1);
    expect(after.records).toBe(1);
  });

  it("a parse that runs too long is stopped, not just abandoned", async () => {
    const started = Date.now();
    const out = await extractCvText(new Uint8Array(readFileSync("fixtures/synthetic-cv.pdf")), "application/pdf", 1);
    expect(out).toMatchObject({ status: "failed", reason: "timed out" });
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("R3: pagination and visible read errors", () => {
  /** Walk every page of a paged list, oldest direction, then back again, checking order and coverage. */
  async function walk<T extends { id: string }>(load: (cursor?: string, dir?: string) => Promise<{ rows: T[]; older: string | null; newer: string | null }>) {
    const forward: string[] = [];
    let page = await load();
    expect(page.newer).toBeNull();
    const pages = [page];
    while (true) {
      forward.push(...page.rows.map((r) => r.id));
      if (!page.older) break;
      page = await load(page.older, "older");
      pages.push(page);
    }
    // And back again with "newer" from the last page to the first.
    const backward: string[] = [...page.rows.map((r) => r.id)];
    while (page.newer) {
      page = await load(page.newer, "newer");
      backward.unshift(...page.rows.map((r) => r.id));
    }
    expect(backward).toEqual(forward);
    return forward;
  }

  it("more than 500 closed applications neither hide active ones nor become unreachable, with equal timestamps", async () => {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    const same = "2026-12-01T10:00:00.000000+00:00";
    const jobs = (await adminClient().from("jobs").insert(Array.from({ length: 520 }, (_, i) => ({ user_id: U.userId, title: `Old ${i}`, company: "Co" }))).select("id")).data!;
    expect((await adminClient().from("applications").insert(jobs.map((j) => ({ user_id: U.userId, job_id: j.id, stage: "closed", closed_reason: "old", updated_at: same, created_at: same })))).error).toBeNull();
    for (let i = 0; i < 3; i++) await addJob(ctx, { title: `Active ${i}`, company: "Now" });

    const board = await listBoard(ctx);
    expect(board.columns.find((c) => c.column === "saved")!.cards.map((c) => c.job.title).sort()).toEqual(["Active 0", "Active 1", "Active 2"]);
    expect(board.closedTotal).toBe(520);
    expect(board.columns.some((c) => (c.column as string) === "closed")).toBe(false);

    const ids = await walk((cursor, dir) => listStage(ctx, "closed", cursor, dir));
    expect(new Set(ids).size).toBe(520);
    expect((await listStage(ctx, "closed")).total).toBe(520);
    // A tampered cursor falls back to the first page rather than failing or skipping.
    expect((await listStage(ctx, "closed", "not-a-cursor", "older")).rows[0].id).toBe(ids[0]);
    await expect(listStage(ctx, "nonsense")).rejects.toThrow(/Unknown stage/);
  });

  it("more than 1,000 history entries, notes and documents are all reachable, with equal timestamps", async () => {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    const { job, application } = await addJob(ctx, { title: "PM", company: "Acme" });
    const same = "2026-12-02T09:00:00.000000+00:00";
    const events = Array.from({ length: 1050 }, () => ({ user_id: U.userId, application_id: application.id, kind: "note_added", provenance: "manual", created_at: same }));
    for (let i = 0; i < events.length; i += 350) expect((await U.client.from("application_events").insert(events.slice(i, i + 350))).error).toBeNull();
    const notes = Array.from({ length: 120 }, (_, i) => ({ user_id: U.userId, application_id: application.id, body: `n${i}`, created_at: same }));
    expect((await U.client.from("notes").insert(notes)).error).toBeNull();
    const pv = (await adminClient().from("profile_versions").insert({ user_id: U.userId, version: 1, status: "draft", data: {} }).select("id").single()).data!.id;
    const docs = Array.from({ length: 1010 }, () => ({ user_id: U.userId, job_id: job.id, profile_version_id: pv, kind: "cover_letter", origin: "manual", content: { text: "x", fact_ids: [], checks: [] }, created_at: same }));
    for (let i = 0; i < docs.length; i += 505) expect((await adminClient().from("document_versions").insert(docs.slice(i, i + 505))).error).toBeNull();

    const evIds = await walk(async (cursor, dir) => (await listTimeline(ctx, application.id, { events: cursor, eventsDir: dir })).events);
    expect(new Set(evIds).size).toBe(1051); // 1,050 plus the "created" event
    const noteIds = await walk(async (cursor, dir) => (await listTimeline(ctx, application.id, { notes: cursor, notesDir: dir })).notes);
    expect(new Set(noteIds).size).toBe(120);
    const docIds = await walk((cursor, dir) => listDocuments(ctx, job.id, cursor, dir));
    expect(new Set(docIds).size).toBe(1010);
  });

  it("failed reads are errors, not empty results", async () => {
    const U = await makeUser();
    const failing = new Proxy(U.client, {
      get(target, prop) {
        if (prop === "from") return () => ({ select: () => { const q = { eq: () => q, neq: () => q, gt: () => q, lte: () => q, order: () => q, limit: () => Promise.resolve({ data: null, error: { message: "injected read failure" } }), maybeSingle: () => Promise.resolve({ data: null, error: { message: "injected read failure" } }), or: () => q }; return q; } });
        const v = (target as never)[prop as never] as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    }) as SupabaseClient;
    const ctx = { supabase: failing, userId: U.userId };
    await expect(latestAssessment(ctx, randomUUID())).rejects.toThrow(/injected read failure/);
    await expect(getAccount(ctx)).rejects.toThrow(/injected read failure/);
    await expect(listBoard(ctx)).rejects.toThrow(/injected read failure/);
    await expect(listDocuments(ctx, randomUUID())).rejects.toThrow(/injected read failure/);
  });
});

describe("R4: account deletion is recorded, frozen and resumable", () => {
  const ALL = ["account_deletions", "accounts", "profile_versions", "cv_documents", "cv_upload_attempts", "jobs", "applications", "application_events", "notes", "assessments", "handoff_requests", "document_versions"];

  /** A user with a row in every private table and two stored CV files. */
  async function fullUser() {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    await storeCv(ctx);
    await storeCv(ctx);
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "T", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "SQL reports" }] }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    const { job, application } = await addJob(ctx, { title: "Analyst", company: "Acme", description: "SQL reporting" });
    await runAssessment(ctx, job.id);
    await createHandoffRequest(ctx, job.id, ["F1"], false);
    await addNote(ctx, application.id, "called recruiter");
    const pv = (await U.client.from("profile_versions").select("id").eq("status", "approved").single()).data!.id;
    expect((await adminClient().from("document_versions").insert({ user_id: U.userId, job_id: job.id, profile_version_id: pv, kind: "cover_letter", origin: "manual", content: { text: "x", fact_ids: [], checks: [] } })).error).toBeNull();
    return { U, ctx, job };
  }

  async function counts(userId: string) {
    const out: Record<string, number> = {};
    for (const t of ALL) {
      const r = await adminClient().from(t).select("user_id", { count: "exact", head: true }).eq("user_id", userId);
      expect(r.error).toBeNull();
      out[t] = r.count ?? 0;
    }
    out.files = ((await adminClient().storage.from("cvs").list(userId)).data ?? []).length;
    return out;
  }

  /** The client with some calls failing. */
  function failingClient(client: SupabaseClient, opts: { remove?: () => boolean; rpc?: (name: string) => boolean }) {
    return new Proxy(client, {
      get(target, prop) {
        if (prop === "rpc") {
          return (name: string, args?: Record<string, unknown>) =>
            opts.rpc?.(name) ? Promise.resolve({ data: null, error: { message: `injected ${name} failure` } }) : target.rpc(name, args);
        }
        if (prop === "storage") {
          return { from: (b: string) => {
            const bucket = target.storage.from(b);
            return new Proxy(bucket, { get: (t, p) => (p === "remove" && opts.remove?.() ? async () => ({ data: null, error: { message: "injected remove failure" } }) : ((t as never)[p as never] as (...a: unknown[]) => unknown).bind(t)) });
          } };
        }
        const v = (target as never)[prop as never] as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    }) as SupabaseClient;
  }

  async function expectFrozen(ctx: { supabase: SupabaseClient; userId: string }, jobId: string) {
    await expect(addJob(ctx, { title: "New", company: "Co" })).rejects.toThrow(/account is being deleted/);
    expect((await ctx.supabase.from("jobs").update({ title: "Edited" }).eq("id", jobId)).error?.message).toMatch(/account is being deleted/);
    const appId = (await ctx.supabase.from("applications").select("id").eq("job_id", jobId).single()).data!.id;
    expect((await ctx.supabase.from("notes").insert({ user_id: ctx.userId, application_id: appId, body: "x" })).error?.message).toMatch(/account is being deleted/);
    await expect(moveStage(ctx, appId, "preparing")).rejects.toThrow(/account is being deleted/);
    await expect(uploadCv(ctx, new File([readFileSync("fixtures/synthetic-cv.txt")], "cv.txt"))).rejects.toThrow(/being deleted/);
    // Reads still work, so export stays available while locked.
    expect((await ctx.supabase.from("jobs").select("id").eq("id", jobId)).error).toBeNull();
  }

  it("a successful deletion removes every private row and file", async () => {
    const { U, ctx } = await fullUser();
    const before = await counts(U.userId);
    for (const t of ["accounts", "profile_versions", "cv_documents", "cv_upload_attempts", "jobs", "applications", "application_events", "notes", "assessments", "handoff_requests", "document_versions"]) expect(before[t], t).toBeGreaterThan(0);
    expect(before.files).toBe(2);
    await deleteAccount(ctx);
    expect(Object.values(await counts(U.userId)).every((n) => n === 0)).toBe(true);
    expect((await adminClient().auth.admin.getUserById(U.userId)).data.user).toBeNull();
  });

  it("a storage failure leaves a locked account with the reason saved, and finishing it later works", async () => {
    const { U, ctx, job } = await fullUser();
    const broken = { supabase: failingClient(U.client, { remove: () => true }), userId: U.userId };
    await expect(deleteAccount(broken)).rejects.toThrow(/injected remove failure/);
    const state = await getDeletionState(ctx);
    expect(state).toMatchObject({ attempts: 1, last_error: expect.stringMatching(/injected remove failure/) });
    expect((await counts(U.userId)).files).toBe(2);
    expect((await adminClient().auth.admin.getUserById(U.userId)).data.user).toBeTruthy();
    await expectFrozen(ctx, job.id);
    await deleteAccount(ctx);
    expect(Object.values(await counts(U.userId)).every((n) => n === 0)).toBe(true);
  });

  it("a failed final step leaves no files, a locked account and a pending request; repeating resumes, not resets", async () => {
    const { U, ctx, job } = await fullUser();
    const broken = { supabase: failingClient(U.client, { rpc: (n) => n === "delete_my_account" }), userId: U.userId };
    await expect(deleteAccount(broken)).rejects.toThrow(/injected delete_my_account failure/);
    await expect(deleteAccount(broken)).rejects.toThrow(/injected delete_my_account failure/);
    const state = (await getDeletionState(ctx))!;
    expect(state.attempts).toBe(2);
    const c = await counts(U.userId);
    expect(c.files).toBe(0);
    expect(c.jobs).toBe(1);
    await expectFrozen(ctx, job.id);
    // The original request time is kept across attempts.
    await deleteAccount(ctx);
    expect((await adminClient().auth.admin.getUserById(U.userId)).data.user).toBeNull();
    expect(Object.values(await counts(U.userId)).every((n) => n === 0)).toBe(true);
  });

  it("a process that stopped right after starting is picked up by a fresh session", async () => {
    const { U, ctx } = await fullUser();
    expect((await U.client.rpc("begin_account_deletion")).error).toBeNull();
    // "Restart": a new sign-in session, no state carried in the app.
    const email = (await adminClient().auth.admin.getUserById(U.userId)).data.user!.email!;
    const password = randomUUID();
    await adminClient().auth.admin.updateUserById(U.userId, { password });
    const fresh = createClient(URL_, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    expect((await fresh.auth.signInWithPassword({ email, password })).error).toBeNull();
    const freshCtx = { supabase: fresh, userId: U.userId };
    expect(await getDeletionState(freshCtx)).toMatchObject({ attempts: 1 });
    await deleteAccount(freshCtx);
    expect(Object.values(await counts(U.userId)).every((n) => n === 0)).toBe(true);
    void ctx;
  });

  it("an upload under way cannot store a file once deletion has started, and racing uploads leave nothing behind", async () => {
    const { U, ctx } = await fullUser();
    const admit = await U.client.rpc("admit_cv_upload", { p_bytes: 100, p_ext: "txt" });
    expect(admit.error).toBeNull();
    const path = (admit.data as { path: string }).path;
    expect((await U.client.rpc("begin_account_deletion")).error).toBeNull();
    const put = await U.client.storage.from("cvs").upload(path, new Blob(["late file"], { type: "text/plain" }));
    expect(put.error).not.toBeNull();
    expect((await U.client.rpc("admit_cv_upload", { p_bytes: 100, p_ext: "txt" })).error?.message).toMatch(/account is being deleted/);
    await deleteAccount(ctx);
    expect(Object.values(await counts(U.userId)).every((n) => n === 0)).toBe(true);

    // And uploads started at the same moment as deletion: whatever order they land in, nothing survives.
    const V = await makeUser();
    const vctx = { supabase: V.client, userId: V.userId };
    await storeCv(vctx);
    const file = () => new File([readFileSync("fixtures/synthetic-cv.txt")], "cv.txt");
    await Promise.allSettled([uploadCv(vctx, file()), uploadCv(vctx, file()), deleteAccount(vctx), uploadCv(vctx, file())]);
    if (await getDeletionState(vctx).catch(() => null)) await deleteAccount(vctx);
    expect((await adminClient().auth.admin.getUserById(V.userId)).data.user).toBeNull();
    expect(Object.values(await counts(V.userId)).every((n) => n === 0)).toBe(true);
  });

  it("the database refuses the final step unless deletion was started", async () => {
    const U = await makeUser();
    expect((await U.client.rpc("delete_my_account")).error?.message).toMatch(/start deletion first/);
    expect((await adminClient().auth.admin.getUserById(U.userId)).data.user).toBeTruthy();
    // Nobody else's deletion can be started or read.
    expect((await U.client.from("account_deletions").select("user_id")).data).toEqual([]);
  });
});

describe("R5: confirmation control and atomic, retry-safe writes", () => {
  async function setup() {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    const { job, application } = await addJob(ctx, { title: "Analyst", company: "Acme", location: "Pune", description: "SQL" });
    const card = async () => (await U.client.from("applications").select("*").eq("id", application.id).single()).data!;
    const events = async (kind: string) => ((await U.client.from("application_events").select("id").eq("application_id", application.id).eq("kind", kind)).data ?? []).length;
    return { U, ctx, job, application, card, events };
  }

  it("a card moved to Applied by hand can be confirmed directly, once", async () => {
    const { ctx, application, card, events } = await setup();
    await moveStage(ctx, application.id, "applied");
    expect(needsConfirmation(await card())).toBe(true);
    await Promise.all([1, 2, 3].map(() => answerConfirmation(ctx, application.id, "submitted")));
    expect((await card()).applied_provenance).toBe("candidate_confirmed");
    expect(needsConfirmation(await card())).toBe(false);
    expect(await events("submission_confirmed")).toBe(1);
    // Cards moved straight to Interviewing were never confirmed either.
    const other = await addJob(ctx, { title: "PM", company: "Beta" });
    await moveStage(ctx, other.application.id, "interviewing");
    expect(needsConfirmation((await ctx.supabase.from("applications").select("*").eq("id", other.application.id).single()).data!)).toBe(true);
  });

  it("Still working snoozes the banner, keeps the question, and logs once", async () => {
    const { ctx, application, card, events } = await setup();
    await recordExternalOpen(ctx, application.id, "https://example.com/job");
    expect((await listAwaitingConfirmation(ctx)).map((c) => c.id)).toEqual([application.id]);
    await answerConfirmation(ctx, application.id, "still_working");
    await answerConfirmation(ctx, application.id, "still_working");
    expect(await events("still_working")).toBe(1);
    expect((await listAwaitingConfirmation(ctx))).toEqual([]);
    const c = await card();
    expect(c.awaiting_confirmation).toBe(true);
    expect(needsConfirmation(c)).toBe(true);
    // Confirming while snoozed works without reopening the employer's site.
    await answerConfirmation(ctx, application.id, "submitted");
    expect((await card())).toMatchObject({ stage: "applied", applied_provenance: "candidate_confirmed", confirm_snoozed_until: null });
  });

  it("Didn't apply withdraws the question once and never changes the stage", async () => {
    const { ctx, application, card, events } = await setup();
    await recordExternalOpen(ctx, application.id, "https://example.com/job");
    await answerConfirmation(ctx, application.id, "did_not_apply");
    await answerConfirmation(ctx, application.id, "did_not_apply");
    expect(await events("did_not_apply")).toBe(1);
    expect(await card()).toMatchObject({ stage: "preparing", awaiting_confirmation: false, applied_provenance: null });
    await expect(answerConfirmation(ctx, application.id, "maybe" as never)).rejects.toThrow(/unknown answer/);
  });

  it("marking a document as used changes the label and history together, once per change", async () => {
    const { U, ctx, job, events } = await setup();
    const pv = (await adminClient().from("profile_versions").insert({ user_id: U.userId, version: 1, status: "draft", data: {} }).select("id").single()).data!.id;
    const ins = await adminClient().from("document_versions").insert([
      { user_id: U.userId, job_id: job.id, profile_version_id: pv, kind: "cover_letter", origin: "manual", status: "approved", content: { text: "x", fact_ids: [], checks: [] } },
      { user_id: U.userId, job_id: job.id, profile_version_id: pv, kind: "cv_wording", origin: "manual", status: "draft", content: { items: [], fact_ids: [], checks: [] } },
    ]).select("id, status");
    expect(ins.error).toBeNull();
    const approved = ins.data!.find((d) => d.status === "approved")!.id;
    const draft = ins.data!.find((d) => d.status === "draft")!.id;
    await Promise.all([1, 2, 3, 4].map(() => setDocumentUsed(ctx, approved, true)));
    expect(await events("document_marked_used")).toBe(1);
    await setDocumentUsed(ctx, approved, false);
    await setDocumentUsed(ctx, approved, false);
    expect(await events("document_unmarked")).toBe(1);
    expect((await U.client.from("document_versions").select("usage_label").eq("id", approved).single()).data!.usage_label).toBe("prepared");
    await expect(setDocumentUsed(ctx, draft, true)).rejects.toThrow(/Approve this document first/);
    // Another user cannot touch it.
    const V = await makeUser();
    await expect(setDocumentUsed({ supabase: V.client, userId: V.userId }, approved, true)).rejects.toThrow(/Document not found/);
  });

  it("a job edit is one transaction: retries log once, and the fit check and link follow", async () => {
    const { U, ctx, job, application, card, events } = await setup();
    expect((await adminClient().from("assessments").insert({ user_id: U.userId, job_id: job.id, profile_version_id: (await adminClient().from("profile_versions").insert({ user_id: U.userId, version: 1, status: "draft", data: {} }).select("id").single()).data!.id, method: "test", result: {} })).error).toBeNull();
    const edit = { title: "Senior Analyst", company: "Acme", location: "Pune", description: "SQL", source_url: "https://example.com/new" };
    const results = await Promise.all([1, 2, 3].map(() => updateJob(ctx, job.id, edit)));
    expect(results.filter((r) => r.changed.length > 0)).toHaveLength(1);
    expect(results.find((r) => r.changed.length > 0)!.changed.sort()).toEqual(["source_url", "title"]);
    expect(await events("job_edited")).toBe(1);
    expect((await U.client.from("assessments").select("id").eq("job_id", job.id)).data).toEqual([]);
    expect((await card()).employer_url).toBe("https://example.com/new");
    expect((await updateJob(ctx, job.id, edit)).changed).toEqual([]);
    // Changing only the company keeps the fit check rule (company is not compared) and still logs.
    await updateJob(ctx, job.id, { ...edit, company: "Acme Labs" });
    expect(await events("job_edited")).toBe(2);
    void application;
    const V = await makeUser();
    await expect(updateJob({ supabase: V.client, userId: V.userId }, job.id, edit)).rejects.toThrow(/not found/);
  });

  it("documents from before job details were recorded say so instead of borrowing today's details", () => {
    const legacy = { kind: "cover_letter", origin: "manual", usage_label: "prepared", reported_provider: null, content: { text: "Dear team", fact_ids: [], checks: [] } } as unknown as DocumentVersion;
    expect(renderDocumentText(legacy, "Senior Analyst", "Acme")).toMatch(/^Cover letter for Senior Analyst at Acme \(the job as it is listed now; its details when this was prepared were not recorded\)/);
  });
});

describe("Track board: outcomes, Ghosted, follow-ups and rounds", () => {
  it("closes with an outcome and optional note, reopens into the stage it left, and logs both", async () => {
    const { application } = await addJob(ctxA(), { title: "Board 1", company: "Kite" });
    await moveStage(ctxA(), application.id, "interviewing");
    const closed = await moveStage(ctxA(), application.id, "closed", "rejected", "  Went with an internal candidate  ");
    expect(closed).toMatchObject({ stage: "closed", close_outcome: "rejected", closed_reason: "Went with an internal candidate" });
    const back = await reopen(ctxA(), application.id);
    expect(back).toMatchObject({ stage: "interviewing", close_outcome: null, closed_reason: null });
    const { events } = await listTimeline(ctxA(), application.id);
    expect(events.rows.find((e) => e.to_stage === "closed")?.detail).toEqual({ outcome: "rejected", reason: "Went with an internal candidate" });
  });

  it("closes a quiet Ghosted card as ghosted for good, which takes it off the board until reopened", async () => {
    const { application } = await addJob(ctxA(), { title: "Board 1b", company: "Wren" });
    await moveStage(ctxA(), application.id, "on_hold");
    const closed = await moveStage(ctxA(), application.id, "closed", "ghosted");
    expect(closed).toMatchObject({ stage: "closed", close_outcome: "ghosted", closed_reason: null });
    const board = await listBoard(ctxA());
    expect(board.columns.some((c) => c.cards.some((x) => x.id === application.id))).toBe(false);
    const { events } = await listTimeline(ctxA(), application.id);
    expect(events.rows.find((e) => e.to_stage === "closed")?.detail).toEqual({ outcome: "ghosted" });
    expect(await reopen(ctxA(), application.id)).toMatchObject({ stage: "on_hold", close_outcome: null });
    // The database refuses outcomes it does not know, whichever way they arrive.
    const rpc = await ctxA().supabase.rpc("move_application", { p_application_id: application.id, p_stage: "closed", p_outcome: "lost", p_note: null });
    expect(rpc.error?.message).toMatch(/closing needs an outcome/);
    await expect(moveStage(ctxA(), application.id, "closed", "lost")).rejects.toThrow(/Choose how this application ended/);
  });

  it("Ghosted is a stage of its own, shown in its own column", async () => {
    const { application } = await addJob(ctxA(), { title: "Board 2", company: "Gull" });
    await moveStage(ctxA(), application.id, "on_hold");
    const board = await listBoard(ctxA());
    expect(board.columns.find((c) => c.column === "on_hold")!.cards.some((c) => c.id === application.id)).toBe(true);
  });

  it("an Applied card shows in Follow up after 7 days; following up restarts the clock; only Applied cards can be followed up", async () => {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    const { application } = await addJob(ctx, { title: "Board 3", company: "Orchard" });
    await expect(markFollowedUp(ctx, application.id)).rejects.toThrow(/Only applications in Applied/);
    await moveStage(ctx, application.id, "applied");
    const col = async (now: Date) => (await listBoard(ctx, "due", now)).columns.find((c) => c.cards.some((x) => x.id === application.id))!.column;
    const in8days = new Date(Date.now() + 8 * 864e5);
    expect(await col(new Date())).toBe("applied");
    expect(await col(in8days)).toBe("followup");
    expect((await listStage(ctx, "followup", undefined, undefined, in8days)).total).toBe(1);
    // Make the card 10 days old, then follow up: it leaves Follow up because the clock restarts.
    await adminClient().from("applications").update({ stage_changed_at: new Date(Date.now() - 10 * 864e5).toISOString() }).eq("id", application.id);
    expect(await col(new Date())).toBe("followup");
    await markFollowedUp(ctx, application.id);
    expect(await col(new Date())).toBe("applied");
    expect(await col(new Date(Date.now() + 6 * 864e5))).toBe("applied");
    expect(await col(in8days)).toBe("followup");
    const { events } = await listTimeline(ctx, application.id);
    expect(events.rows.some((e) => e.kind === "followed_up")).toBe(true);
    // Moving into Applied again restarts the clock too (set by the database on every stage change).
    await moveStage(ctx, application.id, "interviewing");
    await moveStage(ctx, application.id, "applied");
    const row = (await U.client.from("applications").select("stage_changed_at, follow_up_from").eq("id", application.id).single()).data!;
    expect(new Date(row.follow_up_from).getTime()).toBeGreaterThanOrEqual(new Date(row.stage_changed_at).getTime());
  });

  it("sets and clears the interview round, keeps it across moves, and refuses other users' cards", async () => {
    const { application } = await addJob(ctxA(), { title: "Board 4", company: "Harbour" });
    await moveStage(ctxA(), application.id, "interviewing");
    await setInterviewRound(ctxA(), application.id, "  Round 2: CEO ");
    await expect(setInterviewRound(ctxA(), application.id, "x".repeat(41))).rejects.toThrow(/40 characters/);
    await moveStage(ctxA(), application.id, "offer");
    await moveStage(ctxA(), application.id, "interviewing");
    expect((await A.client.from("applications").select("interview_round").eq("id", application.id).single()).data!.interview_round).toBe("Round 2: CEO");
    await setInterviewRound(ctxA(), application.id, "");
    expect((await A.client.from("applications").select("interview_round").eq("id", application.id).single()).data!.interview_round).toBeNull();
    expect((await B.client.rpc("set_interview_round", { p_application_id: application.id, p_round: "x" })).error?.message).toMatch(/not found/);
    expect((await B.client.rpc("mark_followed_up", { p_application_id: application.id })).error?.message).toMatch(/not found/);
    expect((await B.client.rpc("move_application", { p_application_id: application.id, p_stage: "saved", p_outcome: null, p_note: null })).error?.message).toMatch(/not found/);
  });

  it("the old move function still works for the app version live during the update", async () => {
    const { application } = await addJob(ctxA(), { title: "Board 5", company: "Lark" });
    expect((await A.client.rpc("move_stage", { p_application_id: application.id, p_stage: "closed", p_reason: "Not a fit" })).error).toBeNull();
    expect((await A.client.rpc("move_stage", { p_application_id: application.id, p_stage: "applied", p_reason: null })).error).toBeNull();
  });
});
