/**
 * Runs against LOCAL Supabase only (npx supabase start). Creates two synthetic
 * users with the local secret key, then acts as each user with the public key,
 * exactly as the app does.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { addJob, answerConfirmation, recordExternalOpen, moveStage } from "@/lib/services/applications";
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
