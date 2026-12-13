/** Runs against LOCAL Supabase only: what the extension's side panel is given, and to whom. Synthetic data only. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { addJob, moveStage } from "@/lib/services/applications";
import { loadExtensionData } from "@/lib/services/extension";
import { markApplied } from "@/lib/services/hunt-page";
import { addInferredAnswer, saveAnswer } from "@/lib/services/prep";
import type { Ctx } from "@/lib/services/types";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter((m) => m !== null).map((m) => [m[1], m[2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const opts = { auth: { persistSession: false } };
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, opts);

async function makeUser(): Promise<Ctx> {
  const creds = { email: `test-${randomUUID()}@example.test`, password: randomUUID() };
  const { data, error } = await admin.auth.admin.createUser({ ...creds, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  expect((await supabase.auth.signInWithPassword(creds)).error).toBeNull();
  return { supabase, userId: data.user.id };
}

let A: Ctx;
let B: Ctx;
let ready: string;
const docs: Record<string, string> = {};
beforeAll(async () => {
  [A, B] = await Promise.all([makeUser(), makeUser()]);
  // Left as a draft: the daily delivery tests, run at the same time, work through every approved profile.
  const pv = await admin.from("profile_versions").insert({ user_id: A.userId, version: 1, status: "draft", preferences: {}, data: { full_name: "Asha Example", facts: [] } }).select("id").single();
  if (pv.error) throw pv.error;
  const { job, application } = await addJob(A, { title: "Product Lead", company: "Acme Pay", source_url: "https://jobs.example.com/1" });
  ready = job.id;
  await moveStage(A, application.id, "preparing");
  await addJob(A, { title: "Only saved", company: "Acme Pay" });
  const item = (proposed: string) => ({ original: "", proposed, fact_ids: [], reason: "", checks: [] });
  const doc = (kind: string, status: string, created: string, content: object) => ({
    user_id: A.userId, job_id: job.id, profile_version_id: pv.data.id, kind, status, content, origin: "manual", created_at: created, approved_at: status === "approved" ? created : null,
  });
  const rows = await admin.from("document_versions").insert([
    doc("cover_letter", "approved", "2026-12-01T00:00:00Z", { text: "Old letter", fact_ids: [], checks: [] }),
    doc("cover_letter", "approved", "2026-12-02T00:00:00Z", { text: "Approved letter", fact_ids: [], checks: [] }),
    doc("cover_letter", "draft", "2026-12-03T00:00:00Z", { text: "UNCHECKED letter", fact_ids: [], checks: [] }),
    doc("cv_wording", "approved", "2026-12-02T00:00:00Z", { items: [item("Line one"), item("REFUSED line"), item("Line three")], accepted: [0, 2] }),
  ]).select("id, kind, created_at");
  if (rows.error) throw rows.error;
  for (const r of rows.data) docs[`${r.kind} ${r.created_at.slice(0, 10)}`] = r.id;
  await saveAnswer(A, { question: "Current CTC", answer: "24 LPA" });
  await addInferredAnswer(A, { question: "Built onboarding flows?", answer: "UNCHECKED answer", fact_ids: [] });
});
afterAll(async () => { await Promise.all([A, B].map((u) => admin.auth.admin.deleteUser(u.userId))); });

it("gives the latest approved wording of Ready applications, and never a draft or a refused line", async () => {
  const data = await loadExtensionData(A);
  expect(data).toEqual({
    packages: [{
      id: ready, title: "Product Lead", company: "Acme Pay", external_url: "https://jobs.example.com/1",
      cover_note: "Approved letter", tailored_summary: "Line one\n\nLine three", drafts: 1,
      documents: [
        { label: "Tailored CV (Word)", path: `/jobs/${ready}/documents/${docs["cv_wording 2026-12-02"]}?format=cv` },
        { label: "Cover letter (Word)", path: `/jobs/${ready}/documents/${docs["cover_letter 2026-12-02"]}?format=docx` },
      ],
    }],
    answers: [{ question: "Current CTC", answer: "24 LPA" }], answersToFinish: 1,
  });
  expect(JSON.stringify(data)).not.toMatch(/UNCHECKED|REFUSED/);
});

it("keeps one candidate's packages and cards from another", async () => {
  const empty = { packages: [], answers: [], answersToFinish: 0 };
  expect(await loadExtensionData(B)).toEqual(empty);
  // Even asking for A's rows by name, B's database access returns none.
  expect(await loadExtensionData({ supabase: B.supabase, userId: A.userId })).toEqual(empty);
  await expect(markApplied(B, ready)).rejects.toThrow(/moved on/);
  expect((await loadExtensionData(A)).packages).toHaveLength(1);
});

it("marks a Ready application as applied once, dated now", async () => {
  const before = Date.now() - 5000;
  const moved = await markApplied(A, ready);
  expect(moved.stage).toBe("applied");
  expect(new Date(moved.applied_at!).getTime()).toBeGreaterThan(before);
  expect((await loadExtensionData(A)).packages).toEqual([]);
  await expect(markApplied(A, ready)).rejects.toThrow(/moved on/);
});
