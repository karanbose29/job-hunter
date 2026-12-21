import { z } from "zod";
import { scoreJobFit, type JobFit } from "@/lib/fit/score";
import { exactLike } from "@/lib/sources/job-filters";
import { loadReaderRules } from "./learning-rules";
import { getApprovedProfile } from "./profile";
import { UserError, type Ctx } from "./types";

/** What the extension's side panel sends about the job page in front: read on the candidate's click, never stored here. */
export const previewInput = z.object({
  title: z.string().trim().max(300).default(""),
  company: z.string().trim().max(300).default(""),
  location: z.string().trim().max(300).default(""),
  salaryText: z.string().trim().max(300).default(""),
  descriptionText: z.string().max(30000).default(""),
  jobUrl: z.string().trim().max(2000).default(""),
});
export type PreviewInput = z.infer<typeof previewInput>;

export type FitPreview = Pick<JobFit, "fitStatus" | "bucket" | "percentage" | "displayLabel" | "matchedSkills" | "missingSkills" | "gapNotes"> & { alreadySaved: boolean };

const webUrl = (u: string) => (/^https?:\/\//i.test(u) && URL.canParse(u) ? u : "");

/**
 * The fit preview for a job not yet saved: the same plain-rules score as Jobs, Hunt and the job's
 * page (no AI, no credits), and whether the candidate already has the job on their board (same
 * address, or same company and title). Nothing is stored.
 */
export async function previewFit(ctx: Ctx, input: PreviewInput): Promise<FitPreview> {
  const profile = await getApprovedProfile(ctx);
  if (!profile) throw new UserError("Approve your profile on Job Hunter first, then check your fit.");
  const rules = await loadReaderRules(ctx.supabase).catch(() => null);
  const description = [input.descriptionText, input.salaryText ? `Pay: ${input.salaryText}` : ""].filter(Boolean).join("\n\n");
  const fit = scoreJobFit(profile.data, profile.preferences, {
    title: input.title, company: input.company, location: input.location || null, description,
  }, rules?.skills);
  return {
    fitStatus: fit.fitStatus, bucket: fit.bucket, percentage: fit.percentage, displayLabel: fit.displayLabel,
    matchedSkills: fit.matchedSkills, missingSkills: fit.missingSkills, gapNotes: fit.gapNotes,
    alreadySaved: await onBoard(ctx, input),
  };
}

async function onBoard(ctx: Ctx, input: PreviewInput): Promise<boolean> {
  const url = webUrl(input.jobUrl);
  if (url) {
    const byUrl = await ctx.supabase.from("jobs").select("id").eq("user_id", ctx.userId).eq("source_url", url).limit(1);
    if (byUrl.error) throw new Error("load jobs: " + byUrl.error.message);
    if (byUrl.data?.length) return true;
  }
  if (!input.title || !input.company) return false;
  const byName = await ctx.supabase.from("jobs").select("id").eq("user_id", ctx.userId)
    .ilike("company", exactLike(input.company)).ilike("title", exactLike(input.title)).limit(1);
  if (byName.error) throw new Error("load jobs: " + byName.error.message);
  return (byName.data?.length ?? 0) > 0;
}
