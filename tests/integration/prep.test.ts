/** B3 saved answers and message drafts, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { deleteAccount, exportAll } from "@/lib/services/account";
import { addJob } from "@/lib/services/applications";
import { addStarterAnswers, deleteAnswer, listAnswers, listDrafts, resetDraftMessage, saveAnswer, saveDraftMessage } from "@/lib/services/prep";
import { approveDraft, saveDraft, startManualDraft } from "@/lib/services/profile";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { UserError } from "@/lib/services/types";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });

type U = { supabase: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}
async function approve(u: U) {
  await startManualDraft(u);
  await saveDraft(u, profileDataSchema.parse({ full_name: "Synthetic Candidate", headline: "Product Manager", facts: [{ id: "F1", kind: "achievement", text: "Cut onboarding time from 9 days to 4 days" }] }),
    preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru", notice_period: "30 days" }));
  await approveDraft(u);
}

describe("B3 saved answers", () => {
  it("adds common questions once, from the approved profile", async () => {
    const u = await makeUser();
    await expect(addStarterAnswers(u)).rejects.toBeInstanceOf(UserError);
    await approve(u);
    expect(await addStarterAnswers(u)).toBe(6);
    expect(await addStarterAnswers(u)).toBe(0);
    const all = await listAnswers(u);
    expect(all.find((a) => a.question === "What is your notice period?")!.answer).toBe("30 days.");
    expect(all.find((a) => a.question === "Tell us about yourself")!.fact_ids).toEqual(["F1"]);
  });

  it("edits, refuses a duplicate question in any case, deletes, and caps at 100", async () => {
    const u = await makeUser();
    await saveAnswer(u, { question: "Why us?", answer: "Because." });
    await expect(saveAnswer(u, { question: "why US?", answer: "x" })).rejects.toThrow(/already have an answer/);
    const [a] = await listAnswers(u);
    await saveAnswer(u, { question: "Why us?", answer: "Edited." }, a.id);
    expect((await listAnswers(u))[0]).toMatchObject({ answer: "Edited." });
    await deleteAnswer(u, a.id);
    expect(await listAnswers(u)).toEqual([]);
    await u.supabase.from("saved_answers").insert(Array.from({ length: 100 }, (_, i) => ({ user_id: u.userId, question: `Q${i}`, answer: "" })));
    await expect(saveAnswer(u, { question: "One more", answer: "" })).rejects.toThrow(/up to 100/);
  });
});

describe("B3 message drafts", () => {
  it("starts drafts from the profile, saves edits, and resets", async () => {
    const u = await makeUser();
    await approve(u);
    const { job } = await addJob(u, { title: "Product Manager", company: "Acme", description: "x" });
    const first = (await listDrafts(u, job.id))!;
    expect(first.map((d) => [d.kind, d.saved])).toEqual([["outreach", false], ["follow_up", false], ["thank_you", false]]);
    expect(first[0].body).toContain("- Cut onboarding time from 9 days to 4 days.");
    await saveDraftMessage(u, job.id, "outreach", { subject: "Hi", body: "My own words" });
    await saveDraftMessage(u, job.id, "outreach", { subject: "Hi again", body: "My own words, edited" });
    const saved = (await listDrafts(u, job.id))!.find((d) => d.kind === "outreach")!;
    expect(saved).toMatchObject({ saved: true, subject: "Hi again", body: "My own words, edited" });
    expect((await u.supabase.from("message_drafts").select("id")).data).toHaveLength(1);
    await resetDraftMessage(u, job.id, "outreach");
    expect((await listDrafts(u, job.id))![0].saved).toBe(false);
    await expect(saveDraftMessage(u, job.id, "spam", { subject: "", body: "" })).rejects.toThrow(/Unknown message type/);
  });

  it("keeps answers and drafts private", async () => {
    const A = await makeUser();
    const B = await makeUser();
    const { job, application } = await addJob(A, { title: "PM", company: "Acme", description: "x" });
    await saveDraftMessage(A, job.id, "follow_up", { subject: "s", body: "b" });
    await saveAnswer(A, { question: "Private?", answer: "Yes" });
    expect((await B.supabase.from("message_drafts").select("*")).data).toEqual([]);
    expect((await B.supabase.from("saved_answers").select("*")).data).toEqual([]);
    expect(await listDrafts(B, job.id)).toBeNull();
    const intoTheirs = await B.supabase.from("message_drafts").insert({ user_id: B.userId, application_id: application.id, kind: "outreach" });
    expect(intoTheirs.error).toBeTruthy();
    const spoof = await B.supabase.from("saved_answers").insert({ user_id: A.userId, question: "x" });
    expect(spoof.error).toBeTruthy();
    const edit = await B.supabase.from("saved_answers").update({ answer: "hacked" }).eq("user_id", A.userId).select();
    expect(edit.data).toEqual([]);
  });

  it("is exported, frozen during deletion, and deleted with the account", async () => {
    const u = await makeUser();
    const { job } = await addJob(u, { title: "PM", company: "Acme", description: "x" });
    await saveDraftMessage(u, job.id, "thank_you", { subject: "s", body: "b" });
    await saveAnswer(u, { question: "Q", answer: "A" });
    const out = await exportAll(u) as unknown as Record<string, unknown[]>;
    expect(out.saved_answers).toHaveLength(1);
    expect(out.message_drafts).toHaveLength(1);
    expect((await u.supabase.rpc("begin_account_deletion")).error).toBeNull();
    await expect(saveAnswer(u, { question: "Q2", answer: "" })).rejects.toThrow(/being deleted/);
    await expect(saveDraftMessage(u, job.id, "outreach", { subject: "", body: "" })).rejects.toThrow(/being deleted/);
    await deleteAccount(u);
    expect((await admin.from("saved_answers").select("id").eq("user_id", u.userId)).data).toEqual([]);
    expect((await admin.from("message_drafts").select("id").eq("user_id", u.userId)).data).toEqual([]);
  });
});
