"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { deleteJob, getJobWithApplication, moveStage, updateJob } from "@/lib/services/applications";
import { approveDocument, createHandoffRequest, importExternalResult, runAssessment, setDocumentUsed } from "@/lib/services/documents";
import { resetDraftMessage, saveDraftMessage } from "@/lib/services/prep";
import { UserError } from "@/lib/services/types";
import { captureServerEvent } from "@/lib/posthog-server";

async function ctx() {
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}

/** Back to the Hunt page when the form came from there, or to the tab of the job it came from, otherwise to the job. */
const backTo = (fd: FormData, jobId: string, field = "back") => {
  const b = String(fd.get(field) ?? "");
  const job = `/jobs/${jobId}`;
  return b.startsWith("/hunt?") || b === job || b.startsWith(`${job}?tab=`) ? b : job;
};

export async function assessAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  await runAction(`/jobs/${jobId}`, "Fit check updated.", async () => {
    await runAssessment(c, jobId);
    await captureServerEvent(c.userId, "job_fit_assessed", { job_id: jobId });
  });
}

/** Add the description a job was saved without (from the extension, say), then run the fit check on it. */
export async function addDescriptionAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  const description = String(formData.get("description") ?? "").trim();
  await runAction(`/jobs/${jobId}`, "Description saved and fit check updated.", async () => {
    if (!description) throw new UserError("Paste the job description first.");
    const found = await getJobWithApplication(c, jobId);
    if (!found) throw new UserError("That job was not found.");
    const j = found.job;
    await updateJob(c, jobId, {
      title: j.title, company: j.company, location: j.location ?? "", source_url: j.source_url ?? "",
      compensation: j.compensation ?? "", description,
    });
    await runAssessment(c, jobId);
  });
}

/** Save a request and return the exact text to copy. Called from the preparation panel. */
export async function createRequestAction(jobId: string, factIds: string[], includeContact: boolean): Promise<{ ok: true; id: string; text: string } | { ok: false; error: string }> {
  const c = await ctx();
  try {
    const { request, text } = await createHandoffRequest(c, jobId, factIds, includeContact);
    return { ok: true, id: request.id, text };
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    return { ok: false, error: e instanceof UserError ? e.message : "Could not create the request. Please try again." };
  }
}

export async function importAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  let message = "Imported as a draft. Review each change below before approving.";
  await runAction(backTo(formData, jobId), () => message, async () => {
    const outcome = await importExternalResult(c, jobId, String(formData.get("result") ?? ""), String(formData.get("provider") ?? ""));
    if (outcome === "already_imported") message = "This reply was already imported. Its drafts are below.";
    // As after a Hunt Agent run: a Saved job with drafts to review is Ready. Cards further along stay where they are.
    const app = (await getJobWithApplication(c, jobId))?.application;
    if (app?.stage === "saved") await moveStage(c, app.id, "preparing");
  }, backTo(formData, jobId, formData.get("next") ? "next" : "back"));
}

export async function approveDocAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  const accepted = formData.getAll("accept").map((v) => Number(v)).filter((n) => Number.isInteger(n));
  const edited = formData.get("text");
  let message = "Approved. You can download it below.";
  await runAction(backTo(formData, jobId), () => message, async () => {
    const outcome = await approveDocument(c, String(formData.get("doc_id")), accepted, typeof edited === "string" ? edited : undefined);
    if (outcome === "needs_review") message = "Your edit was saved but raised new checks. Review them below, then approve again.";
    await captureServerEvent(c.userId, "document_approved", { job_id: jobId, outcome: outcome === "needs_review" ? "needs_review" : "approved" });
  });
}

export async function documentUseAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  const used = formData.get("used") === "yes";
  await runAction(backTo(formData, jobId), used ? "Marked as used in your application." : "No longer marked as used.", () =>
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
    await captureServerEvent(c.userId, "job_deleted", { job_id: jobId });
  }, "/track");
}

export async function saveMessageAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  await runAction(backTo(formData, jobId), "Draft saved. Nothing was sent.", () =>
    saveDraftMessage(c, jobId, String(formData.get("kind")), { subject: String(formData.get("subject") ?? ""), body: String(formData.get("body") ?? "") }));
}

export async function resetMessageAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  await runAction(backTo(formData, jobId), "Draft started again from your profile.", () => resetDraftMessage(c, jobId, String(formData.get("kind"))));
}
