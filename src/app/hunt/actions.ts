"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { isProvider } from "@/lib/ai/providers";
import { huntFailure, prepareApplicationPackage, runBatchHunt, type BatchSummary, type PackageResult } from "@/lib/services/hunt";
import { confirmInferredAnswer as confirmAnswer } from "@/lib/services/prep";

/**
 * Server actions for the Hunt page (not built yet). They return results instead of redirecting,
 * so the page can show progress and what was prepared.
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

export async function runBatchAction(limit?: number): Promise<ActionResult<BatchSummary>> {
  const c = await ctx();
  const r = await attempt(() => runBatchHunt(c, { limit: typeof limit === "number" ? limit : undefined }));
  if (r.ok) revalidatePath("/track");
  return r;
}

/** The candidate checked an agent's draft answer (and maybe edited it): it becomes their own. */
export async function confirmInferredAnswer(answerId: string, editedText: string): Promise<ActionResult<null>> {
  const c = await ctx();
  const r = await attempt(async () => {
    await confirmAnswer(c, String(answerId), String(editedText ?? ""));
    return null;
  });
  if (r.ok) revalidatePath("/answers");
  return r;
}
