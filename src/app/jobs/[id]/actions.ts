"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { deleteJob, updateJob } from "@/lib/services/applications";
import { approveDocument, importExternalResult, runAssessment, setDocumentUsed } from "@/lib/services/documents";
import { UserError } from "@/lib/services/types";

async function ctx() {
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}

export async function assessAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  await runAction(`/jobs/${jobId}`, "Fit check updated.", () => runAssessment(c, jobId));
}

export async function importAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  const factIds = String(formData.get("fact_ids") ?? "").split(",").filter(Boolean);
  await runAction(`/jobs/${jobId}`, "Imported as a draft. Review each change below before approving.", () =>
    importExternalResult(c, jobId, String(formData.get("result") ?? ""), String(formData.get("provider") ?? ""), factIds, {
      profileVersionId: String(formData.get("profile_version_id") ?? ""),
      jobFingerprint: String(formData.get("job_fingerprint") ?? ""),
    }));
}

export async function approveDocAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  const accepted = formData.getAll("accept").map((v) => Number(v)).filter((n) => Number.isInteger(n));
  const edited = formData.get("text");
  let message = "Approved. You can download it below.";
  await runAction(`/jobs/${jobId}`, () => message, async () => {
    const outcome = await approveDocument(c, String(formData.get("doc_id")), accepted, typeof edited === "string" ? edited : undefined);
    if (outcome === "needs_review") message = "Your edit was saved but raised new checks. Review them below, then approve again.";
  });
}

export async function documentUseAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  const used = formData.get("used") === "yes";
  await runAction(`/jobs/${jobId}`, used ? "Marked as used in your application." : "No longer marked as used.", () =>
    setDocumentUsed(c, String(formData.get("doc_id")), used));
}

export async function editJobAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  const get = (k: string) => String(formData.get(k) ?? "");
  let message = "No changes to save.";
  await runAction(`/jobs/${jobId}/edit`, () => message, async () => {
    const { changed } = await updateJob(c, jobId, {
      title: get("title"), company: get("company"), location: get("location"), source_url: get("source_url"),
      compensation: get("compensation"), description: get("description"),
    });
    if (changed.length > 0) {
      message = changed.some((k) => k === "title" || k === "location" || k === "description")
        ? "Job updated. The fit check was cleared because the job changed; run it again."
        : "Job updated.";
    }
  }, `/jobs/${jobId}`);
}

export async function deleteJobAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  await runAction(`/jobs/${jobId}/edit`, "Job deleted.", async () => {
    if (formData.get("confirm") !== "yes") throw new UserError("Tick the box to confirm you want to delete this job.");
    await deleteJob(c, jobId);
  }, "/track");
}
