import { assessFit, type Assessment } from "@/lib/fit/assess";
import { checkClaims, parseImportedResult, type ClaimCheck } from "@/lib/ai/handoff";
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

export type DocItem = { original: string; proposed: string; fact_ids: string[]; reason: string; checks: ClaimCheck[] };
export type DocContent = { items: DocItem[]; accepted?: number[] } | { text: string; fact_ids: string[]; checks: ClaimCheck[] };

export type DocumentVersion = {
  id: string; job_id: string; profile_version_id: string; kind: "cv_wording" | "cover_letter"; content: DocContent;
  origin: "external_ai" | "manual"; reported_provider: string | null; status: "draft" | "approved";
  usage_label: "prepared" | "submitted"; created_at: string; approved_at: string | null;
};

/** Save what the candidate pasted back from their own AI app as unapproved drafts, with claim checks. */
export async function importExternalResult(ctx: Ctx, jobId: string, raw: string, provider: string, sharedFactIds: string[]) {
  const profile = await getApprovedProfile(ctx);
  if (!profile) throw new UserError("Approve your profile first.");
  const found = await getJobWithApplication(ctx, jobId);
  if (!found) throw new UserError("Job not found.");
  const jobNames = [found.job.company, found.job.title];
  const parsed = parseImportedResult(raw);
  if (!parsed.ok) throw new UserError(parsed.error);
  const shared = profile.data.facts.filter((f) => sharedFactIds.includes(f.id));
  const reportedProvider = ["chatgpt", "claude", "gemini", "other"].includes(provider) ? provider : null;
  const base = { user_id: ctx.userId, job_id: jobId, profile_version_id: profile.id, origin: "external_ai", reported_provider: reportedProvider };
  const rows = [];
  if (parsed.value.suggestions.length) {
    const items: DocItem[] = parsed.value.suggestions.map((s) => ({
      ...s, checks: checkClaims(s.proposed, s.fact_ids, shared, profile.data.skills, jobNames),
    }));
    rows.push({ ...base, kind: "cv_wording", content: { items }, claim_checks: items.flatMap((i) => i.checks) });
  }
  const cl = parsed.value.cover_letter;
  if (cl) {
    const checks = checkClaims(cl.text, cl.fact_ids, shared, profile.data.skills, jobNames);
    rows.push({ ...base, kind: "cover_letter", content: { text: cl.text, fact_ids: cl.fact_ids, checks }, claim_checks: checks });
  }
  must(await ctx.supabase.from("document_versions").insert(rows).select("id"), "save drafts");
}

export async function listDocuments(ctx: Ctx, jobId: string) {
  return must(await ctx.supabase.from("document_versions").select("*").eq("job_id", jobId).eq("user_id", ctx.userId)
    .order("created_at", { ascending: false }), "load documents") as DocumentVersion[];
}

/** Approve a draft. For CV wording the candidate picks which suggestions to accept; blocked ones cannot be accepted. */
export async function approveDocument(ctx: Ctx, docId: string, acceptedIdx: number[], editedText?: string) {
  const doc = (await ctx.supabase.from("document_versions").select("*").eq("id", docId).eq("user_id", ctx.userId).maybeSingle()).data as DocumentVersion | null;
  if (!doc) throw new UserError("Document not found.");
  if (doc.status !== "draft") throw new UserError("This version is already approved.");
  let content: DocContent = doc.content;
  if (doc.kind === "cv_wording" && "items" in content) {
    const items = content.items;
    const accepted = [...new Set(acceptedIdx)].filter((i) => i >= 0 && i < items.length);
    if (accepted.some((i) => items[i].checks.some((c) => c.severity === "block"))) {
      throw new UserError("One of the selected suggestions cites facts that were not shared, so it cannot be accepted.");
    }
    if (accepted.length === 0) throw new UserError("Select at least one suggestion to accept.");
    content = { items, accepted };
  } else if ("text" in content) {
    if (content.checks.some((c) => c.severity === "block")) throw new UserError("This cover letter cites no shared facts, so it cannot be approved. Edit it or import a new one.");
    if (editedText !== undefined && editedText.trim()) content = { ...content, text: editedText.trim().slice(0, 8000) };
  }
  must(await ctx.supabase.from("document_versions").update({ status: "approved", approved_at: new Date().toISOString(), content })
    .eq("id", docId).eq("user_id", ctx.userId).eq("status", "draft").select("id").single(), "approve document");
}

export function renderDocumentText(doc: DocumentVersion, jobTitle: string, company: string) {
  const head = `${doc.kind === "cover_letter" ? "Cover letter" : "CV wording changes"} for ${jobTitle} at ${company}\n` +
    `Status: ${doc.usage_label === "submitted" ? "Used in a submitted application" : "Prepared (not confirmed as submitted)"}\n` +
    `Generated with: ${doc.origin === "external_ai" ? `the candidate's own AI app${doc.reported_provider ? ` (${doc.reported_provider}, reported by the candidate)` : ""}` : "manual"}\n\n`;
  const c = doc.content;
  if ("text" in c) return head + c.text + "\n";
  const accepted = c.accepted ?? [];
  return head + accepted.map((i, n) => `${n + 1}. ${c.items[i].proposed}\n   (replaces: ${c.items[i].original || "new line"})`).join("\n\n") + "\n";
}
