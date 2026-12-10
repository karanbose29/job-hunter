import { createHash } from "node:crypto";
import { assessFit, type Assessment } from "@/lib/fit/assess";
import { checkClaims, checkOriginal, PACKAGE_VERSION, parseImportedResult, type ClaimCheck } from "@/lib/ai/handoff";
import { profileDataSchema } from "@/lib/profile";
import { getApprovedProfile } from "./profile";
import { getJobWithApplication } from "./applications";
import { must, UserError, type Ctx } from "./types";

export async function runAssessment(ctx: Ctx, jobId: string) {
  const profile = await getApprovedProfile(ctx);
  if (!profile) throw new UserError("Approve your profile first.");
  const found = await getJobWithApplication(ctx, jobId);
  if (!found) throw new UserError("Job not found.");
  const result = assessFit(profile.data, profile.preferences, found.job);
  must(await ctx.supabase.from("assessments").insert({
    user_id: ctx.userId, job_id: jobId, profile_version_id: profile.id, method: result.method, result,
  }).select("id").single(), "save assessment");
  return result;
}

export async function latestAssessment(ctx: Ctx, jobId: string) {
  const { data } = await ctx.supabase.from("assessments").select("result, created_at, profile_version_id")
    .eq("job_id", jobId).eq("user_id", ctx.userId).order("created_at", { ascending: false }).limit(1);
  const row = data?.[0];
  return row ? { result: row.result as Assessment, created_at: row.created_at as string, profile_version_id: row.profile_version_id as string } : null;
}

export type SourceFact = { id: string; text: string };
export type DocItem = { original: string; proposed: string; fact_ids: string[]; reason: string; checks: ClaimCheck[]; sources?: SourceFact[] };
/** What the request was built from, so a reply is only ever checked against those exact inputs. */
export type Binding = { profile_version_id: string; job_fingerprint: string; shared_fact_ids: string[]; package_version: string };
/** The job as it was when the document was prepared; exports use this, not the job's current wording. */
export type JobSnapshot = { title: string; company: string; location: string | null };
type Common = { binding?: Binding; job?: JobSnapshot };
export type DocContent = Common & ({ items: DocItem[]; accepted?: number[] } | { text: string; fact_ids: string[]; checks: ClaimCheck[]; sources?: SourceFact[] });

export type DocumentVersion = {
  id: string; job_id: string; profile_version_id: string; kind: "cv_wording" | "cover_letter"; content: DocContent;
  origin: "external_ai" | "manual"; reported_provider: string | null; status: "draft" | "approved";
  usage_label: "prepared" | "submitted"; created_at: string; approved_at: string | null;
};

/** A short fingerprint of the job fields a request or fit check depends on. */
export function jobFingerprint(job: { title: string; company: string; location: string | null; description: string }) {
  return createHash("sha256").update(JSON.stringify([job.title, job.company, job.location ?? "", job.description])).digest("hex").slice(0, 16);
}

export type ImportBinding = { profileVersionId: string; jobFingerprint: string };

/**
 * Save what the candidate pasted back from their own AI app as unapproved drafts, with claim checks.
 * The reply is checked against the exact profile version and job the request was built from;
 * if either changed since, the candidate is asked to copy a fresh request.
 */
export async function importExternalResult(ctx: Ctx, jobId: string, raw: string, provider: string, sharedFactIds: string[], binding: ImportBinding) {
  const profile = await getApprovedProfile(ctx);
  if (!profile) throw new UserError("Approve your profile first.");
  const found = await getJobWithApplication(ctx, jobId);
  if (!found) throw new UserError("Job not found.");
  if (binding.profileVersionId !== profile.id) {
    throw new UserError("Your profile changed after this request was made. Reload the page, copy the new request and ask your AI app again.");
  }
  if (binding.jobFingerprint !== jobFingerprint(found.job)) {
    throw new UserError("This job was edited after this request was made. Reload the page, copy the new request and ask your AI app again.");
  }
  const jobNames = [found.job.company, found.job.title];
  const parsed = parseImportedResult(raw);
  if (!parsed.ok) throw new UserError(parsed.error);
  const shared = profile.data.facts.filter((f) => sharedFactIds.includes(f.id));
  const sourcesFor = (ids: string[]) => shared.filter((f) => ids.includes(f.id)).map((f) => ({ id: f.id, text: f.text }));
  const reportedProvider = ["chatgpt", "claude", "gemini", "other"].includes(provider) ? provider : null;
  const common: Common = {
    binding: { profile_version_id: profile.id, job_fingerprint: jobFingerprint(found.job), shared_fact_ids: shared.map((f) => f.id), package_version: PACKAGE_VERSION },
    job: { title: found.job.title, company: found.job.company, location: found.job.location },
  };
  const base = { user_id: ctx.userId, job_id: jobId, profile_version_id: profile.id, origin: "external_ai", reported_provider: reportedProvider };
  const rows = [];
  if (parsed.value.suggestions.length) {
    const items: DocItem[] = parsed.value.suggestions.map((s) => ({
      ...s,
      sources: sourcesFor(s.fact_ids),
      checks: [...checkClaims(s.proposed, s.fact_ids, shared, profile.data.skills, jobNames), ...checkOriginal(s.original, s.fact_ids, shared)],
    }));
    rows.push({ ...base, kind: "cv_wording", content: { ...common, items }, claim_checks: items.flatMap((i) => i.checks) });
  }
  const cl = parsed.value.cover_letter;
  if (cl) {
    const checks = checkClaims(cl.text, cl.fact_ids, shared, profile.data.skills, jobNames);
    rows.push({ ...base, kind: "cover_letter", content: { ...common, text: cl.text, fact_ids: cl.fact_ids, checks, sources: sourcesFor(cl.fact_ids) }, claim_checks: checks });
  }
  must(await ctx.supabase.from("document_versions").insert(rows).select("id"), "save drafts");
}

export async function listDocuments(ctx: Ctx, jobId: string) {
  return must(await ctx.supabase.from("document_versions").select("*").eq("job_id", jobId).eq("user_id", ctx.userId)
    .order("created_at", { ascending: false }), "load documents") as DocumentVersion[];
}

/** Re-check a cover letter's final text against the profile version and facts it was prepared from. */
async function recheckLetter(ctx: Ctx, doc: DocumentVersion, text: string, factIds: string[]) {
  const pv = must(await ctx.supabase.from("profile_versions").select("data").eq("id", doc.profile_version_id).eq("user_id", ctx.userId).single(), "load profile version") as { data: unknown };
  const profile = profileDataSchema.parse(pv.data);
  const sharedIds = doc.content.binding?.shared_fact_ids;
  const shared = sharedIds ? profile.facts.filter((f) => sharedIds.includes(f.id)) : profile.facts;
  const job = doc.content.job;
  return checkClaims(text, factIds, shared, profile.skills, job ? [job.company, job.title] : []);
}

export type ApproveOutcome = "approved" | "needs_review";

/**
 * Approve a draft. For CV wording the candidate ticks which suggestions to accept; blocked ones cannot be
 * accepted. A cover letter is always re-checked as it will be saved: if an edit raises a warning the
 * candidate has not seen, the edit is kept as the draft and they are asked to review it before approving.
 */
export async function approveDocument(ctx: Ctx, docId: string, acceptedIdx: number[], editedText?: string): Promise<ApproveOutcome> {
  const doc = (await ctx.supabase.from("document_versions").select("*").eq("id", docId).eq("user_id", ctx.userId).maybeSingle()).data as DocumentVersion | null;
  if (!doc) throw new UserError("Document not found.");
  if (doc.status !== "draft") throw new UserError("This version is already approved.");
  let content: DocContent = doc.content;
  let claimChecks: ClaimCheck[];
  if (doc.kind === "cv_wording" && "items" in content) {
    const items = content.items;
    const accepted = [...new Set(acceptedIdx)].filter((i) => i >= 0 && i < items.length);
    if (accepted.some((i) => items[i].checks.some((c) => c.severity === "block"))) {
      throw new UserError("One of the selected suggestions cites facts that were not shared, so it cannot be accepted.");
    }
    if (accepted.length === 0) throw new UserError("Tick at least one suggestion to accept.");
    content = { ...content, items, accepted };
    claimChecks = accepted.flatMap((i) => items[i].checks);
  } else if ("text" in content) {
    const text = editedText !== undefined && editedText.trim() ? editedText.trim().slice(0, 8000) : content.text;
    const checks = await recheckLetter(ctx, doc, text, content.fact_ids);
    const seen = new Set(content.checks.map((c) => c.message));
    const unseen = checks.some((c) => !seen.has(c.message));
    if (text !== content.text || unseen) {
      // Store the checks for exactly this text, whatever happens next.
      content = { ...content, text, checks };
      must(await ctx.supabase.from("document_versions").update({ content, claim_checks: checks })
        .eq("id", docId).eq("user_id", ctx.userId).eq("status", "draft").select("id").single(), "save edited letter");
    }
    if (checks.some((c) => c.severity === "block")) {
      throw new UserError("This cover letter cites no shared facts, so it cannot be approved. Import a new reply that cites your facts.");
    }
    if (unseen) return "needs_review";
    claimChecks = checks;
  } else {
    throw new UserError("This document cannot be approved.");
  }
  must(await ctx.supabase.from("document_versions").update({ status: "approved", approved_at: new Date().toISOString(), content, claim_checks: claimChecks })
    .eq("id", docId).eq("user_id", ctx.userId).eq("status", "draft").select("id").single(), "approve document");
  return "approved";
}

/**
 * The candidate says whether they used this approved document in their application.
 * Only that one version changes; nothing is inferred from "Submitted".
 */
export async function setDocumentUsed(ctx: Ctx, docId: string, used: boolean) {
  const doc = (await ctx.supabase.from("document_versions").select("id, job_id, status").eq("id", docId).eq("user_id", ctx.userId).maybeSingle()).data as Pick<DocumentVersion, "id" | "job_id" | "status"> | null;
  if (!doc) throw new UserError("Document not found.");
  if (doc.status !== "approved") throw new UserError("Approve this document first.");
  must(await ctx.supabase.from("document_versions").update({ usage_label: used ? "submitted" : "prepared" })
    .eq("id", docId).eq("user_id", ctx.userId).eq("status", "approved").select("id").single(), "update document use");
  const app = (await ctx.supabase.from("applications").select("id").eq("job_id", doc.job_id).eq("user_id", ctx.userId).maybeSingle()).data as { id: string } | null;
  if (app) {
    const ev = await ctx.supabase.from("application_events").insert({
      user_id: ctx.userId, application_id: app.id, kind: used ? "document_marked_used" : "document_unmarked",
      provenance: "candidate_reported", detail: { document_id: docId },
    });
    if (ev.error) throw new Error("log event: " + ev.error.message);
  }
}

export function renderDocumentText(doc: DocumentVersion, currentTitle: string, currentCompany: string) {
  const jobTitle = doc.content.job?.title ?? currentTitle;
  const company = doc.content.job?.company ?? currentCompany;
  const head = `${doc.kind === "cover_letter" ? "Cover letter" : "CV wording changes"} for ${jobTitle} at ${company}\n` +
    `Status: ${doc.usage_label === "submitted" ? "You marked this as used in your application" : "Prepared (you have not marked it as used)"}\n` +
    `Generated with: ${doc.origin === "external_ai" ? `the candidate's own AI app${doc.reported_provider ? ` (${doc.reported_provider}, reported by the candidate)` : ""}` : "manual"}\n\n`;
  const c = doc.content;
  if ("text" in c) return head + c.text + "\n";
  const accepted = c.accepted ?? [];
  return head + accepted.map((i, n) => `${n + 1}. ${c.items[i].proposed}\n   (replaces: ${c.items[i].original || "new line"})`).join("\n\n") + "\n";
}
