import { trackEvent } from "@/lib/analytics-server";
import { z } from "zod";
import { buildDraft, DRAFT_KINDS, starterAnswers, type DraftKind } from "@/lib/prep/drafts";
import { getJobWithApplication } from "./applications";
import { latestAssessment } from "./documents";
import { getApprovedProfile } from "./profile";
import { isUuid, must, UserError, type Ctx } from "./types";

/** "verified": the candidate's own words. "inferred": drafted by an agent run, not yet checked by the candidate. */
export type AnswerConfidence = "verified" | "inferred";
export type SavedAnswer = { id: string; question: string; answer: string; fact_ids: string[]; confidence: AnswerConfidence; created_at: string; updated_at: string };
export type MessageDraft = { kind: DraftKind; subject: string; body: string; saved: boolean; updated_at: string | null; fact_ids: string[] };

function dbError(what: string, message: string): never {
  if (message.includes("answer limit reached")) throw new UserError("You can keep up to 100 answers. Delete one to add another.");
  if (message.includes("duplicate key")) throw new UserError("You already have an answer to that question.");
  if (message.includes("account is being deleted")) throw new UserError("Your account is being deleted, so nothing new can be saved.");
  throw new Error(`${what}: ${message}`);
}

// ---------- saved answers ----------

const answerInput = z.object({
  question: z.string().trim().min(1, "Add the question.").max(300),
  answer: z.string().trim().max(4000, "Keep the answer under 4,000 characters."),
});

export async function listAnswers(ctx: Ctx): Promise<SavedAnswer[]> {
  return must(await ctx.supabase.from("saved_answers").select("*").eq("user_id", ctx.userId).order("question").order("id").limit(100), "list answers") as SavedAnswer[];
}

export async function saveAnswer(ctx: Ctx, input: z.input<typeof answerInput>, id?: string) {
  const parsed = answerInput.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const v = parsed.data;
  if (id) {
    if (!isUuid(id)) throw new UserError("That answer no longer exists.");
    // Saving an answer is the candidate standing behind it, so an agent's draft becomes theirs.
    const res = await ctx.supabase.from("saved_answers").update({ question: v.question, answer: v.answer, confidence: "verified" }).eq("id", id).eq("user_id", ctx.userId).select("id");
    if (res.error) dbError("update answer", res.error.message);
    if (!res.data?.length) throw new UserError("That answer no longer exists.");
    return;
  }
  const res = await ctx.supabase.from("saved_answers").insert({ user_id: ctx.userId, question: v.question, answer: v.answer });
  if (res.error) dbError("add answer", res.error.message);
}

/** The candidate checked (and perhaps edited) an agent's draft answer: it becomes their own. */
export async function confirmInferredAnswer(ctx: Ctx, id: string, editedText: string) {
  if (!isUuid(id)) throw new UserError("That answer no longer exists.");
  const answer = editedText.trim();
  if (!answer) throw new UserError("Add the answer.");
  if (answer.length > 4000) throw new UserError("Keep the answer under 4,000 characters.");
  const res = await ctx.supabase.from("saved_answers").update({ answer, confidence: "verified" }).eq("id", id).eq("user_id", ctx.userId).select("id");
  if (res.error) dbError("confirm answer", res.error.message);
  if (!res.data?.length) throw new UserError("That answer no longer exists.");
  await trackEvent(ctx.userId, "answer_verified");
}

export type InferredInsert = "added" | "exists" | "full";

/**
 * Keep an agent's draft answer as "inferred", for the candidate to check. Never replaces an
 * answer already saved to the same question, whoever wrote it.
 */
export async function addInferredAnswer(ctx: Ctx, input: { question: string; answer: string; fact_ids: string[] }): Promise<InferredInsert> {
  const res = await ctx.supabase.from("saved_answers").insert({
    user_id: ctx.userId, question: input.question.trim().slice(0, 300), answer: input.answer.trim().slice(0, 4000),
    fact_ids: input.fact_ids, confidence: "inferred",
  });
  if (res.error?.code === "23505") return "exists";
  if (res.error?.message.includes("answer limit reached")) return "full";
  if (res.error) dbError("add drafted answer", res.error.message);
  return "added";
}

export async function deleteAnswer(ctx: Ctx, id: string) {
  if (!isUuid(id)) throw new UserError("That answer no longer exists.");
  const res = await ctx.supabase.from("saved_answers").delete().eq("id", id).eq("user_id", ctx.userId);
  if (res.error) dbError("delete answer", res.error.message);
}

/** Add the common questions not already saved, started from the approved profile. Returns how many were added. */
export async function addStarterAnswers(ctx: Ctx): Promise<number> {
  const profile = await getApprovedProfile(ctx);
  if (!profile) throw new UserError("Approve your profile first, so answers can start from it.");
  const have = new Set((await listAnswers(ctx)).map((a) => a.question.toLowerCase()));
  const rows = starterAnswers(profile.data, profile.preferences).filter((s) => !have.has(s.question.toLowerCase()))
    .map((s) => ({ user_id: ctx.userId, question: s.question, answer: s.answer, fact_ids: s.fact_ids }));
  let added = 0;
  for (const row of rows) {
    const res = await ctx.supabase.from("saved_answers").insert(row);
    // Added meanwhile (another tab): keep theirs.
    if (res.error?.code === "23505") continue;
    if (res.error) dbError("add starter answers", res.error.message);
    added++;
  }
  return added;
}

// ---------- message drafts ----------

/** The three drafts for an application: the candidate's saved text where there is one, otherwise a fresh start from the approved profile. */
export async function listDrafts(ctx: Ctx, jobId: string): Promise<MessageDraft[] | null> {
  const found = await getJobWithApplication(ctx, jobId);
  if (!found?.application) return null;
  const [profile, assessment, saved] = await Promise.all([
    getApprovedProfile(ctx),
    latestAssessment(ctx, jobId),
    ctx.supabase.from("message_drafts").select("*").eq("application_id", found.application.id).eq("user_id", ctx.userId),
  ]);
  if (saved.error) throw new Error("load drafts: " + saved.error.message);
  const byKind = new Map((saved.data ?? []).map((d) => [d.kind as DraftKind, d]));
  // Evidence the fit check found, but only from the profile version it was run against.
  const evidence = assessment && profile && assessment.profile_version_id === profile.id
    ? assessment.result.strengths.flatMap((s) => s.evidence.map((e) => e.fact_id)).filter((id): id is string => !!id)
    : [];
  return DRAFT_KINDS.map((kind) => {
    const own = byKind.get(kind);
    if (own) return { kind, subject: own.subject, body: own.body, saved: true, updated_at: own.updated_at, fact_ids: [] };
    const d = profile ? buildDraft(kind, profile.data, found.job, evidence) : buildDraft(kind, { full_name: "", email: "", phone: "", headline: "", location: "", years_experience: null, skills: [], facts: [] }, found.job);
    return { kind, subject: d.subject, body: d.body, saved: false, updated_at: null, fact_ids: d.fact_ids };
  });
}

const draftInput = z.object({ subject: z.string().trim().max(300), body: z.string().trim().max(6000, "Keep the message under 6,000 characters.") });

export async function saveDraftMessage(ctx: Ctx, jobId: string, kind: string, input: z.input<typeof draftInput>) {
  if (!(DRAFT_KINDS as readonly string[]).includes(kind)) throw new UserError("Unknown message type.");
  const parsed = draftInput.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const found = await getJobWithApplication(ctx, jobId);
  if (!found?.application) throw new UserError("Job not found.");
  const res = await ctx.supabase.from("message_drafts").upsert(
    { user_id: ctx.userId, application_id: found.application.id, kind, subject: parsed.data.subject, body: parsed.data.body },
    { onConflict: "application_id,kind" },
  );
  if (res.error) dbError("save draft", res.error.message);
}

/** Forget the saved text, so the draft starts again from the approved profile. */
export async function resetDraftMessage(ctx: Ctx, jobId: string, kind: string) {
  const found = await getJobWithApplication(ctx, jobId);
  if (!found?.application) throw new UserError("Job not found.");
  const res = await ctx.supabase.from("message_drafts").delete().eq("application_id", found.application.id).eq("kind", kind).eq("user_id", ctx.userId);
  if (res.error) dbError("reset draft", res.error.message);
}
