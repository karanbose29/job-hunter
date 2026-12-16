import { z } from "zod";
import { betaStatus } from "@/lib/beta";
import { sameOrigin } from "@/lib/same-origin";
import { createClient } from "@/lib/supabase/server";
import { PROVIDERS } from "@/lib/ai/providers";
import { adaptApplicationPackage, huntFailure, prepareApplicationPackage, runBatchHunt, setHostedAgreed, BATCH_MAX } from "@/lib/services/hunt";

export const dynamic = "force-dynamic";
// A batch prepares up to five jobs, two at a time, each up to ~30 seconds at the provider.
export const maxDuration = 300;

const body = z.object({
  jobId: z.string().uuid().optional(),
  donorApplicationId: z.string().uuid().optional(),
  batchLimit: z.number().int().min(1).max(BATCH_MAX).optional(),
  providerOverride: z.enum(PROVIDERS).optional(),
  /** The candidate pressed "Agree": recorded before anything is sent to Job Hunter's AI. */
  agree: z.literal(true).optional(),
  questions: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
}).refine((b) => !b.donorApplicationId || b.jobId, "Name the job to prepare.");

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });

/**
 * Prepare one tracked job ({jobId}), from a similar earlier package when {donorApplicationId} names one, or a batch of the best open matches ({batchLimit}) for the
 * signed-in candidate. 200 with the result; 401 signed out; 400 bad input; 429 monthly runs used
 * up; 428 Job Hunter's AI needs the candidate's agreement first; 422 the AI provider failed (the run is handed back).
 */
export async function POST(req: Request) {
  // Same-site JSON only: a form on another site cannot send this with the candidate's cookies.
  if (!sameOrigin(req)) return json({ error: "Cross-site requests are not accepted." }, 403);
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: "Send JSON." }, 415);

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return json({ error: "Sign in first." }, 401);
  if ((await betaStatus(supabase, data.user.id)) !== "approved") return json({ error: "Your account is waiting for approval." }, 403);

  let input: z.infer<typeof body>;
  try {
    const parsed = body.safeParse(await req.json());
    if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? "Bad request." }, 400);
    input = parsed.data;
  } catch {
    return json({ error: "Send JSON." }, 400);
  }

  const ctx = { supabase, userId: data.user.id };
  try {
    if (input.agree) await setHostedAgreed(ctx, true);
    if (input.jobId && input.donorApplicationId) {
      return json(await adaptApplicationPackage(ctx, { targetJobId: input.jobId, donorApplicationId: input.donorApplicationId, providerOverride: input.providerOverride, questions: input.questions }));
    }
    if (input.jobId) {
      return json(await prepareApplicationPackage(ctx, { jobId: input.jobId, providerOverride: input.providerOverride, questions: input.questions }));
    }
    return json(await runBatchHunt(ctx, { limit: input.batchLimit }));
  } catch (e) {
    const f = huntFailure(e);
    return json({ error: f.message, ...(f.extra ?? {}) }, f.status);
  }
}
