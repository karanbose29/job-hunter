/**
 * Runs against LOCAL Supabase only (npx supabase start). Creates two synthetic
 * users with the local secret key, then acts as each user with the public key,
 * exactly as the app does.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { deleteAccount, exportAll } from "@/lib/services/account";
import { addJob, addNote, answerConfirmation, deleteJob, recordExternalOpen, moveStage, updateJob } from "@/lib/services/applications";
import { approveDocument, importExternalResult, jobFingerprint, renderDocumentText, runAssessment, setDocumentUsed, type DocumentVersion } from "@/lib/services/documents";
import { approveDraft, saveDraft, startManualDraft } from "@/lib/services/profile";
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
    const path = `${A.userId}/${randomUUID()}.pdf`;
    const up = await A.client.storage.from("cvs").upload(path, readFileSync("fixtures/synthetic-cv.pdf"), { contentType: "application/pdf" });
    expect(up.error).toBeNull();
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

  it("rejects unsafe employer links and closing without a reason", async () => {
    const { application } = await addJob(ctxA(), { title: "PM6", company: "Acme", description: "x" });
    await expect(recordExternalOpen(ctxA(), application.id, "javascript:alert(1)")).rejects.toThrow();
    await expect(moveStage(ctxA(), application.id, "closed", "")).rejects.toThrow(/reason/);
    const moved = await moveStage(ctxA(), application.id, "closed", "Withdrew");
    expect(moved.stage).toBe("closed");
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
    await saveDraft(ctx, data, preferencesSchema.parse({}));
    await approveDraft(ctx);
    const first = (await U.client.from("accounts").select("trial_started_at").single()).data!.trial_started_at;
    expect(first).toBeTruthy();

    const approved = (await U.client.from("profile_versions").select("id").eq("status", "approved").single()).data!;
    const tamper = await U.client.from("profile_versions").update({ data: { ...data, full_name: "Changed" } }).eq("id", approved.id);
    expect(tamper.error).toBeTruthy();

    await startManualDraft(ctx);
    await saveDraft(ctx, data, preferencesSchema.parse({}));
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
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "Test Person", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "Analyst using SQL" }] }), preferencesSchema.parse({}));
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
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "Test Person", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "Prepared weekly SQL reports for the sales team" }] }), preferencesSchema.parse({}));
    await approveDraft(ctx);
    const pv = (await U.client.from("profile_versions").select("id").eq("status", "approved").single()).data!.id as string;
    const { job, application } = await addJob(ctx, { title: "Analyst", company: "Acme", location: "Bengaluru", description: "Needs SQL reporting" });
    const binding = { profileVersionId: pv, jobFingerprint: jobFingerprint(job) };
    const reply = JSON.stringify({ suggestions: [{ original: "Prepared weekly SQL reports for the sales team", proposed: "Prepared weekly SQL reports for sales", fact_ids: ["F1"] }], cover_letter: { text: "I prepared weekly SQL reports for the sales team.", fact_ids: ["F1"] } });
    const docs = async () => (await U.client.from("document_versions").select("*").order("kind")).data as DocumentVersion[];
    return { U, ctx, job, application, binding, reply, docs, pv };
  }

  it("JH-04: rejects a reply made for an older profile or an edited job", async () => {
    const { ctx, job, binding, reply } = await setup();
    await expect(importExternalResult(ctx, job.id, reply, "claude", ["F1"], { ...binding, profileVersionId: randomUUID() })).rejects.toThrow(/profile changed/);
    await expect(importExternalResult(ctx, job.id, reply, "claude", ["F1"], { ...binding, jobFingerprint: "stale" })).rejects.toThrow(/job was edited/);
    await importExternalResult(ctx, job.id, reply, "claude", ["F1"], binding);
  });

  it("JH-02: an edited cover letter is re-checked before it can be approved", async () => {
    const { ctx, job, binding, reply, docs } = await setup();
    await importExternalResult(ctx, job.id, reply, "claude", ["F1"], binding);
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
    const { ctx, job, application, binding, reply, docs } = await setup();
    await importExternalResult(ctx, job.id, reply, "claude", ["F1"], binding);
    for (const d of await docs()) await approveDocument(ctx, d.id, [0]);
    await recordExternalOpen(ctx, application.id, "https://example.com/apply");
    await answerConfirmation(ctx, application.id, "submitted");
    expect((await docs()).map((d) => d.usage_label)).toEqual(["prepared", "prepared"]);
    const [letter] = await docs();
    await setDocumentUsed(ctx, letter.id, true);
    expect((await docs()).map((d) => [d.kind, d.usage_label])).toEqual([["cover_letter", "submitted"], ["cv_wording", "prepared"]]);
    // A newer draft prepared later is not relabelled by answering again.
    await importExternalResult(ctx, job.id, reply, "claude", ["F1"], binding);
    await answerConfirmation(ctx, application.id, "submitted");
    expect((await docs()).filter((d) => d.usage_label === "submitted")).toHaveLength(1);
  });

  it("JH-06: editing location clears the fit check; exports keep the job as it was", async () => {
    const { U, ctx, job, binding, reply, docs } = await setup();
    await runAssessment(ctx, job.id);
    await importExternalResult(ctx, job.id, reply, "claude", ["F1"], binding);
    const letter = (await docs()).find((d) => d.kind === "cover_letter")!;
    await approveDocument(ctx, letter.id, []);
    await updateJob(ctx, job.id, { title: "Senior Analyst", company: "Other Co", location: "Mumbai", description: "Needs SQL reporting" });
    expect((await U.client.from("assessments").select("id").eq("job_id", job.id)).data).toEqual([]);
    const approved = (await docs()).find((d) => d.id === letter.id)!;
    expect(renderDocumentText(approved, "Senior Analyst", "Other Co")).toMatch(/^Cover letter for Analyst at Acme/);
  });
});

describe("audit fixes: export, deletion and upload limits", () => {
  const pdf = (n: number) => new TextEncoder().encode(`%PDF-1.4 test file ${n}`);

  it("JH-08: export includes every row past the 1,000-row cap, and links to original CV files", async () => {
    const U = await makeUser();
    const ctx = { supabase: U.client, userId: U.userId };
    const { application } = await addJob(ctx, { title: "PM", company: "Acme" });
    for (let i = 0; i < 1100; i += 275) {
      const rows = Array.from({ length: 275 }, (_, k) => ({ user_id: U.userId, application_id: application.id, body: `note ${i + k}` }));
      expect((await U.client.from("notes").insert(rows)).error).toBeNull();
    }
    expect((await U.client.storage.from("cvs").upload(`${U.userId}/cv.pdf`, pdf(1), { contentType: "application/pdf" })).error).toBeNull();
    const out = await exportAll(ctx) as { notes: unknown[]; cv_files: { path: string; download_url: string }[] };
    expect(out.notes).toHaveLength(1100);
    expect(out.cv_files).toHaveLength(1);
    const res = await fetch(out.cv_files[0].download_url);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("%PDF-1.4 test file 1");
  });

  it("JH-09: the database refuses to delete an account while files remain; the app removes files first", async () => {
    const U = await makeUser();
    expect((await U.client.storage.from("cvs").upload(`${U.userId}/a.pdf`, pdf(2), { contentType: "application/pdf" })).error).toBeNull();
    const direct = await U.client.rpc("delete_my_account");
    expect(direct.error?.message).toMatch(/remove CV files/);
    expect((await adminClient().auth.admin.getUserById(U.userId)).data.user).toBeTruthy();
    await deleteAccount({ supabase: U.client, userId: U.userId });
    expect((await adminClient().auth.admin.getUserById(U.userId)).data.user).toBeNull();
    expect((await adminClient().storage.from("cvs").list(U.userId)).data).toEqual([]);
  });

  it("JH-11: storage caps files per user and the database caps uploads per hour", async () => {
    const U = await makeUser();
    for (let i = 0; i < 30; i++) {
      expect((await U.client.storage.from("cvs").upload(`${U.userId}/f${i}.pdf`, pdf(i), { contentType: "application/pdf" })).error).toBeNull();
    }
    expect((await U.client.storage.from("cvs").upload(`${U.userId}/f30.pdf`, pdf(30), { contentType: "application/pdf" })).error).toBeTruthy();
    const row = (i: number) => ({ user_id: U.userId, storage_path: `${U.userId}/f${i}.pdf`, filename: "cv.pdf", mime_type: "application/pdf", size_bytes: 10, parse_status: "parsed" });
    for (let i = 0; i < 10; i++) expect((await U.client.from("cv_documents").insert(row(i))).error).toBeNull();
    expect((await U.client.from("cv_documents").insert(row(10))).error?.message).toMatch(/too many uploads/);
  });
});
