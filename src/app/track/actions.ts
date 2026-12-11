"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import {
  addJob, addNote, answerConfirmation, moveStage, recordExternalOpen, setNextAction, type ConfirmationAnswer,
} from "@/lib/services/applications";
import { UserError } from "@/lib/services/types";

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
    const { job } = await addJob(c, {
      title: get("title"), company: get("company"), location: get("location"), source_url: get("source_url"),
      compensation: get("compensation"), description: get("description"),
    }, get("request_id"));
    jobId = job.id;
  }, undefined, () => `/jobs/${jobId}`);
}

export async function moveStageAction(formData: FormData) {
  const c = await ctx();
  await runAction(back(formData, "/track"), "Card moved.", () =>
    moveStage(c, String(formData.get("application_id")), String(formData.get("stage")), String(formData.get("closed_reason") ?? "")));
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
