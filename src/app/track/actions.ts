"use server";
import { revalidatePath } from "next/cache";
import { nameLater } from "@/lib/share";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import {
  addJob, addNote, answerConfirmation, markFollowedUp, moveStage, recordExternalOpen, reopen, setInterviewRound, setNextAction,
  type ConfirmationAnswer,
} from "@/lib/services/applications";
import { UserError } from "@/lib/services/types";
import { captureServerEvent } from "@/lib/posthog-server";

async function ctx() {
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}
const back = (fd: FormData, fallback: string) => {
  const b = String(fd.get("back") ?? "");
  return b.startsWith("/") && !b.startsWith("//") ? b : fallback;
};

export async function addJobAction(formData: FormData) {
  const c = await ctx();
  const get = (k: string) => String(formData.get(k) ?? "");
  let jobId = "";
  // On failure runAction redirects back to the form with the message.
  await runAction("/jobs/new", "Job saved to your board.", async () => {
    // A job shared as a bare link may be saved before it is named; it gets a stand-in title and company.
    const later = !get("title").trim() && !get("company").trim() ? nameLater(get("source_url")) : null;
    const { job } = await addJob(c, {
      title: later?.title ?? get("title"), company: later?.company ?? get("company"), location: get("location"), source_url: get("source_url"),
      compensation: get("compensation"), description: get("description"),
    }, get("request_id"));
    jobId = job.id;
    await captureServerEvent(c.userId, "job_added", { job_id: job.id, has_description: Boolean(get("description").trim()), has_source_url: Boolean(get("source_url").trim()) });
  }, undefined, () => `/jobs/${jobId}`);
}

export async function moveStageAction(formData: FormData) {
  const c = await ctx();
  await runAction(back(formData, "/track"), "Card moved.", async () => {
    const stage = String(formData.get("stage"));
    const outcome = String(formData.get("outcome") ?? "");
    await moveStage(c, String(formData.get("application_id")), stage, outcome, String(formData.get("note") ?? ""));
    await captureServerEvent(c.userId, "application_stage_changed", { stage, outcome: outcome || undefined, source: "form" });
  });
}

export async function followedUpAction(formData: FormData) {
  const c = await ctx();
  await runAction(back(formData, "/track"), "Follow-up recorded. If there is no reply in 7 days it shows in Follow up again.", () =>
    markFollowedUp(c, String(formData.get("application_id"))));
}

export async function roundAction(formData: FormData) {
  const c = await ctx();
  await runAction(back(formData, "/track"), "Interview round saved.", () =>
    setInterviewRound(c, String(formData.get("application_id")), String(formData.get("round") ?? "")));
}

export async function reopenAction(formData: FormData) {
  const c = await ctx();
  await runAction(back(formData, "/track/closed"), "Application reopened.", async () => { await reopen(c, String(formData.get("application_id"))); });
}

type Result = { ok: true } | { ok: false; error: string };
const fail = (e: unknown): Result => {
  if (e instanceof UserError) return { ok: false, error: e.message };
  if (e instanceof Error && /account is being deleted/.test(e.message)) return { ok: false, error: "Your account is being deleted, so changes are no longer saved." };
  console.error("[track]", e instanceof Error ? e.message : "unknown");
  return { ok: false, error: "That did not save. Please try again." };
};

/** The board's drag-and-drop and move menu call these directly, then refresh the page. */
export async function moveCard(applicationId: string, stage: string, outcome?: string, note?: string): Promise<Result> {
  try {
    const c = await ctx();
    await moveStage(c, applicationId, stage, outcome, note);
    await captureServerEvent(c.userId, "application_stage_changed", { stage, outcome: outcome || undefined, source: "board" });
    revalidatePath("/track");
    return { ok: true };
  } catch (e) { return fail(e); }
}
export async function followUpCard(applicationId: string): Promise<Result> {
  try {
    await markFollowedUp(await ctx(), applicationId);
    revalidatePath("/track");
    return { ok: true };
  } catch (e) { return fail(e); }
}
export async function roundCard(applicationId: string, round: string): Promise<Result> {
  try {
    await setInterviewRound(await ctx(), applicationId, round);
    revalidatePath("/track");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function nextActionAction(formData: FormData) {
  const c = await ctx();
  await runAction(back(formData, "/track"), "Next action saved.", () =>
    setNextAction(c, String(formData.get("application_id")), String(formData.get("next_action") ?? ""), String(formData.get("next_action_due") ?? "")));
}

export async function addNoteAction(formData: FormData) {
  const c = await ctx();
  await runAction(back(formData, "/track"), "Note added.", () =>
    addNote(c, String(formData.get("application_id")), String(formData.get("body") ?? "")));
}

export async function confirmAction(formData: FormData) {
  const c = await ctx();
  const answer = String(formData.get("answer")) as ConfirmationAnswer;
  const messages: Record<ConfirmationAnswer, string> = {
    submitted: "Marked as applied (confirmed by you).",
    still_working: "OK. We will ask again in a few days. You can confirm on the card any time.",
    did_not_apply: "Noted. We will not ask about this one unless you open the employer's site again.",
  };
  await runAction(back(formData, "/track"), messages[answer] ?? "Saved.", async () => {
    if (!(answer in messages)) throw new UserError("Unknown answer.");
    await answerConfirmation(c, String(formData.get("application_id")), answer);
  });
}

/** Called from the client right before it opens the employer's site in a new tab. */
export async function recordExternalOpenAction(applicationId: string, url: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const c = await ctx();
  try {
    const safe = await recordExternalOpen(c, applicationId, url);
    revalidatePath("/track");
    return { ok: true, url: safe };
  } catch (e) {
    return { ok: false, error: e instanceof UserError ? e.message : "Could not record this. Please try again." };
  }
}
