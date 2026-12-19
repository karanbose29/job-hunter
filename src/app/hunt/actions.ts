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
import { addSortRule, removeSortRule } from "@/lib/services/sort-rules";
import { ruleLabel } from "@/lib/sort-rules";
import { isUuid } from "@/lib/services/types";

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
  if (r.ok) revalidatePath(`/jobs/${r.value.jobId}`);
  return r;
}

export async function runBatchAction(limit?: number, sort?: string): Promise<ActionResult<BatchSummary>> {
  const c = await ctx();
  const r = await attempt(() => runBatchHunt(c, { limit: typeof limit === "number" ? limit : undefined, sort: sort === "pay" ? "pay" : "fit" }));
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

/** Back to the matches after a skip, naming the skipped posting (for Undo and "Why?") and any rule just added. */
const skippedHref = (foundId: string, ruleId?: string) =>
  `${MATCHES}&skipped=${encodeURIComponent(foundId)}${ruleId ? `&rule=${encodeURIComponent(ruleId)}` : ""}`;

/**
 * Take a job out of the queue: an unsaved match is hidden, a saved job is closed. Either can be undone.
 * After skipping a match the page asks why (optional), so similar jobs can sort lower.
 */
export async function skipMatchAction(fd: FormData) {
  const c = await ctx();
  const jobId = id(fd, "job_id");
  const foundId = id(fd, "found_id");
  if (jobId) {
    await runAction(MATCHES, "Closed. You can reopen it from Closed jobs in your account menu.", async () => {
      await moveStage(c, await cardIn(c, jobId, "saved"), "closed", "withdrawn", "Skipped on the Hunt page");
    });
  }
  await runAction(MATCHES, "Skipped.", () => dismissFound(c, foundId, true), skippedHref(foundId));
}

/** Undo a skip: the match is back in the queue. */
export async function unskipMatchAction(fd: FormData) {
  const c = await ctx();
  await runAction(MATCHES, "Back in your matches.", () => dismissFound(c, id(fd, "found_id"), false));
}

/** The reason for a skip: jobs like it sort lower. */
export async function skipReasonAction(fd: FormData) {
  const c = await ctx();
  const foundId = id(fd, "found_id");
  let label = "";
  let ruleId = "";
  await runAction(isUuid(foundId) ? skippedHref(foundId) : MATCHES, () => `${label} will sort lower. They stay on your list.`, async () => {
    const r = await addSortRule(c, foundId, fd.get("kind"));
    label = ruleLabel(r);
    ruleId = r.id;
  }, undefined, () => skippedHref(foundId, ruleId));
}

/** Undo a reason: the rule goes, and the page asks again. */
export async function undoSkipReasonAction(fd: FormData) {
  const c = await ctx();
  const foundId = id(fd, "found_id");
  await runAction(isUuid(foundId) ? skippedHref(foundId) : MATCHES, "Skipped.", () => removeSortRule(c, id(fd, "rule_id")));
}

/** The candidate says they applied. The card moves to Applied on Track, dated now. */
export async function markAppliedAction(fd: FormData) {
  const c = await ctx();
  await runAction("/hunt?view=ready", "Marked as applied. Find it in Applied on Track.", async () => {
    await markApplied(c, id(fd, "job_id"));
  });
}
