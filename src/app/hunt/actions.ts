"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { isProvider } from "@/lib/ai/providers";
import { moveStage } from "@/lib/services/applications";
import { huntFailure, prepareApplicationPackage, resolveQuestions, runBatchHunt, type BatchSummary, type PackageResult } from "@/lib/services/hunt";
import { cardIn, markApplied } from "@/lib/services/hunt-page";
import { confirmInferredAnswer as confirmAnswer, listAnswers } from "@/lib/services/prep";
import { dismissFound, saveFound } from "@/lib/services/sources";
import { captureServerEvent } from "@/lib/posthog-server";
import { logServer } from "@/lib/posthog-logs";

/**
 * Server actions for the Hunt page. Those its buttons call return results instead of redirecting,
 * so the page can show progress; those its forms post to go back to the page with a message.
 */
export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

async function ctx() {
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}

async function attempt<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    const f = huntFailure(e);
    return { ok: false, error: f.message, status: f.status };
  }
}

export async function prepareJobAction(jobId: string, opts: { provider?: string; questions?: string[] } = {}): Promise<ActionResult<PackageResult>> {
  const c = await ctx();
  const r = await attempt(() => prepareApplicationPackage(c, {
    jobId: String(jobId),
    providerOverride: opts.provider && isProvider(opts.provider) ? opts.provider : undefined,
    questions: Array.isArray(opts.questions) ? opts.questions.filter((q): q is string => typeof q === "string").slice(0, 20) : undefined,
  }));
  if (r.ok) {
    revalidatePath(`/jobs/${r.value.jobId}`);
    await captureServerEvent(c.userId, "application_package_prepared", { job_id: r.value.jobId, provider_override: opts.provider && isProvider(opts.provider) ? opts.provider : undefined });
    logServer("info", "application package prepared", { posthogDistinctId: c.userId, job_id: r.value.jobId });
  } else {
    logServer("warn", "application package preparation failed", { posthogDistinctId: c.userId, job_id: String(jobId), status: r.status });
  }
  return r;
}

export async function runBatchAction(limit?: number): Promise<ActionResult<BatchSummary>> {
  const c = await ctx();
  const r = await attempt(() => runBatchHunt(c, { limit: typeof limit === "number" ? limit : undefined }));
  if (r.ok) revalidatePath("/track");
  return r;
}

/** The candidate checked an answer (and maybe edited it): an agent's draft becomes their own. */
export async function confirmInferredAnswer(answerId: string, editedText: string): Promise<ActionResult<null>> {
  const c = await ctx();
  const r = await attempt(async () => {
    await confirmAnswer(c, String(answerId), String(editedText ?? ""));
    return null;
  });
  if (r.ok) {
    revalidatePath("/answers");
    revalidatePath("/hunt");
  }
  return r;
}

/** Put a matched posting on the tracker, so it can be prepared. Saving it twice returns the same job. */
export async function trackFoundAction(foundId: string): Promise<ActionResult<{ jobId: string }>> {
  const c = await ctx();
  return attempt(async () => ({ jobId: (await saveFound(c, String(foundId))).job.id }));
}

/** Which of the form's questions the candidate already has answers to, so a run is used only for new ones. */
export async function checkQuestionsAction(questions: string[]): Promise<ActionResult<{ known: number; pending: number; fresh: string[] }>> {
  const c = await ctx();
  return attempt(async () => {
    const list = Array.isArray(questions) ? questions.filter((q): q is string => typeof q === "string").slice(0, 20) : [];
    const r = resolveQuestions(list, await listAnswers(c));
    return { known: r.known.length, pending: r.pending.length, fresh: r.fresh };
  });
}

const id = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const MATCHES = "/hunt?view=matches";

/** Prepare by hand: put the job on the tracker if needed, then open the copy-and-paste panel for it. */
export async function startHandoffAction(fd: FormData) {
  const c = await ctx();
  let jobId = id(fd, "job_id");
  await runAction(MATCHES, "Copy the request below into your AI app, then paste its reply.", async () => {
    if (!jobId) jobId = (await saveFound(c, id(fd, "found_id"))).job.id;
  }, undefined, () => `${MATCHES}&job=${encodeURIComponent(jobId)}`);
}

/** Take a job out of the queue: an unsaved match is hidden, a saved job is closed. Both can be undone where the message says. */
export async function skipMatchAction(fd: FormData) {
  const c = await ctx();
  const jobId = id(fd, "job_id");
  await runAction(MATCHES, jobId ? "Closed. You can reopen it from Closed jobs in your account menu." : "Skipped. You can show it again from Hidden on Jobs.", async () => {
    if (!jobId) return dismissFound(c, id(fd, "found_id"), true);
    await moveStage(c, await cardIn(c, jobId, "saved"), "closed", "withdrawn", "Skipped on the Hunt page");
  });
}

/** The candidate says they applied. The card moves to Applied on Track, dated now. */
export async function markAppliedAction(fd: FormData) {
  const c = await ctx();
  await runAction("/hunt?view=ready", "Marked as applied. Find it in Applied on Track.", async () => {
    await markApplied(c, id(fd, "job_id"));
    await captureServerEvent(c.userId, "application_marked_applied", { job_id: id(fd, "job_id"), source: "hunt_page" });
  });
}
