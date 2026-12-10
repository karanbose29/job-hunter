"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { approveDocument, importExternalResult, runAssessment } from "@/lib/services/documents";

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
    importExternalResult(c, jobId, String(formData.get("result") ?? ""), String(formData.get("provider") ?? ""), factIds));
}

export async function approveDocAction(formData: FormData) {
  const c = await ctx();
  const jobId = String(formData.get("job_id"));
  const accepted = formData.getAll("accept").map((v) => Number(v)).filter((n) => Number.isInteger(n));
  const edited = formData.get("text");
  await runAction(`/jobs/${jobId}`, "Approved. You can download it below.", () =>
    approveDocument(c, String(formData.get("doc_id")), accepted, typeof edited === "string" ? edited : undefined));
}
