import { createHash } from "node:crypto";
import { type Assessment } from "@/lib/fit/assess";
import { scoreJobFit } from "@/lib/fit/score";
import { barelyReworded, buildHandoffPackage, checkAims, checkBorrowed, checkClaims, checkLetter, checkOriginal, checkTense, inFactTense, normText, PACKAGE_VERSION, parseImportedResult, readableReason, withoutFactLabels, type ClaimCheck, type HandoffRequest, type ImportedResult } from "@/lib/ai/handoff";
import { profileDataSchema } from "@/lib/profile";
import { aiSource, HOSTED_SUFFIX, OWN_KEY_SUFFIX } from "@/lib/ai/provenance";
import { getApprovedProfile } from "./profile";
import { getJobWithApplication } from "./applications";
import { keysetPage, type Page } from "./paging";
import { assembleCv, type CvDocument, type WordingChange } from "@/lib/cv/assemble";
import { draftEditSignal, recordLearning } from "./learning";
import { isUuid, maybe, must, UserError, type Ctx } from "./types";

export async function runAssessment(ctx: Ctx, jobId: string) {
  const profile = await getApprovedProfile(ctx);
  if (!profile) throw new UserError("Approve your profile first.");
  const found = await getJobWithApplication(ctx, jobId);
  if (!found) throw new UserError("Job not found.");
  // The check scoreJobFit makes everywhere else, on the same normalised text.
  const result = scoreJobFit(profile.data, profile.preferences, found.job).assessment;
  must(await ctx.supabase.from("assessments").insert({
    user_id: ctx.userId, job_id: jobId, profile_version_id: profile.id, method: result.method, result,
  }).select("id").single(), "save assessment");
  return result;
}

export async function latestAssessment(ctx: Ctx, jobId: string) {
  const data = maybe(await ctx.supabase.from("assessments").select("result, created_at, profile_version_id")
    .eq("job_id", jobId).eq("user_id", ctx.userId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1), "load fit check");
  const row = data?.[0];
  return row ? { result: row.result as Assessment, created_at: row.created_at as string, profile_version_id: row.profile_version_id as string } : null;
}

export type SourceFact = { id: string; text: string };
export type DocItem = { original: string; proposed: string; fact_ids: string[]; reason: string; checks: ClaimCheck[]; sources?: SourceFact[] };
/** What the request was built from, so a reply is only ever checked against those exact inputs. */
export type Binding = { profile_version_id: string; job_fingerprint: string; shared_fact_ids: string[]; package_version: string; request_id?: string; inputs_sha256?: string };
/** The job as it was when the document was prepared; exports use this, not the job's current wording. */
export type JobSnapshot = { title: string; company: string; location: string | null };
/** The candidate's earlier application a draft started from. */
export type AdaptedFrom = { application_id: string; title: string; company: string };
type Common = { binding?: Binding; job?: JobSnapshot; adapted_from?: AdaptedFrom };
export type DocContent = Common & ({ items: DocItem[]; accepted?: number[] } | { text: string; fact_ids: string[]; checks: ClaimCheck[]; sources?: SourceFact[] });

export type DocumentVersion = {
  id: string; job_id: string; profile_version_id: string; kind: "cv_wording" | "cover_letter"; content: DocContent;
  origin: "external_ai" | "manual"; reported_provider: string | null; status: "draft" | "approved";
  usage_label: "prepared" | "submitted"; created_at: string; approved_at: string | null; handoff_request_id: string | null;
};

/** A short fingerprint of the job fields a request or fit check depends on. */
export function jobFingerprint(job: { title: string; company: string; location: string | null; description: string }) {
  return createHash("sha256").update(JSON.stringify([job.title, job.company, job.location ?? "", job.description])).digest("hex").slice(0, 16);
}


/**
 * Save a request before the candidate copies it: the database records the approved profile version,
 * the job as it is now, and the chosen facts word for word. Returns the request and the exact text to copy.
 */
export async function createHandoffRequest(ctx: Ctx, jobId: string, factIds: string[], includeContact: boolean) {
  if (!isUuid(jobId)) throw new UserError("Job not found.");
  const ids = [...new Set(factIds.filter((id) => /^F\d+$/.test(id)))];
  if (ids.length === 0) throw new UserError("Choose at least one fact to share.");
  const res = await ctx.supabase.rpc("create_handoff_request", {
    p_job_id: jobId, p_fact_ids: ids, p_include_contact: includeContact, p_package_version: PACKAGE_VERSION,
  });
  if (res.error) {
    if (/approve your profile/.test(res.error.message)) throw new UserError("Approve your profile first.");
    if (/job not found/.test(res.error.message)) throw new UserError("Job not found.");
    if (/unknown fact/.test(res.error.message)) throw new UserError("Some of the chosen facts are no longer in your profile. Reload the page and choose again.");
    throw new Error("create request: " + res.error.message);
  }
  const request = res.data as HandoffRequest;
  return { request, text: buildHandoffPackage(request) };
}

async function getHandoffRequest(ctx: Ctx, requestId: string) {
  const res = await ctx.supabase.from("handoff_requests").select("*").eq("id", requestId).eq("user_id", ctx.userId).maybeSingle();
  if (res.error) throw new Error("load request: " + res.error.message);
  return res.data as HandoffRequest | null;
}

/**
 * An adapted draft must not still name the earlier job's company. Not raised when the candidate's
 * own facts name it (they worked there) or it is the same company.
 */
function earlierCompanyCheck(text: string, from: AdaptedFrom | undefined, company: string, facts: { text: string }[]): ClaimCheck[] {
  const name = from?.company.trim();
  if (!name) return [];
  const names = (t: string) => ` ${normText(t)} `.includes(` ${normText(name)} `);
  if (!normText(name) || !names(text) || names(company) || facts.some((f) => names(f.text))) return [];
  return [{ severity: "warn", message: `Still names ${name}, the company this was adapted from. Change it before you use this.` }];
}

export type ImportOutcome = "imported" | "already_imported";

/** Takes our fact ids out of wording drafted for this request. */
export function factLabelCleaner(req: Pick<HandoffRequest, "facts" | "job_snapshot" | "profile_header">) {
  const words = realWordsOf(req);
  const ids = req.facts.map((f) => f.id);
  return (text: string) => withoutFactLabels(text, ids, words);
}

/** Everything the candidate or the job really says, so an id-like word there (an F1 visa) is not taken for one of our fact ids. */
function realWordsOf(req: Pick<HandoffRequest, "facts" | "job_snapshot" | "profile_header">) {
  const job = req.job_snapshot;
  return [...req.facts.map((f) => f.text), ...(req.profile_header.skills ?? []), req.profile_header.headline ?? "", job.title, job.company, job.description].join("\n");
}

/**
 * What a reply becomes before it is saved: our fact ids taken out, finished work put back in the past, lines that change nothing left
 * out, and every line and the letter checked. Pure, so the evals score exactly what candidates see.
 */
export function draftsFromReply(value: ImportedResult, req: HandoffRequest, adaptedFrom?: AdaptedFrom) {
  const snap = req.job_snapshot;
  const jobNames = [snap.company, snap.title, snap.location ?? ""];
  const shared = req.facts;
  const skills = req.profile_header.skills ?? [];
  const sourcesFor = (ids: string[]) => shared.filter((f) => ids.includes(f.id)).map((f) => ({ id: f.id, text: f.text }));
  const clean = factLabelCleaner(req);
  // A line that reads the same as the candidate's own is not a suggestion, so it is left out. Nor is one that only swaps a joining word.
  const words = realWordsOf(req);
  const items: DocItem[] = value.suggestions.map((s) => ({ ...s, proposed: inFactTense(s.original, clean(s.proposed)), reason: readableReason(s.reason, words) })).filter((s) => s.proposed)
    .filter((s) => ![s.original, ...shared.filter((f) => s.fact_ids.includes(f.id)).map((f) => f.text)].some((t) => barelyReworded(t, s.proposed)))
    .map((s) => ({
      ...s,
      sources: sourcesFor(s.fact_ids),
      checks: [...checkClaims(s.proposed, s.fact_ids, shared, skills, jobNames), ...checkOriginal(s.original, s.fact_ids, shared), ...checkTense(s.original, s.proposed), ...checkAims(s.proposed, s.fact_ids, shared), ...checkBorrowed(s.proposed, s.fact_ids, shared, skills, snap.description), ...earlierCompanyCheck(s.proposed, adaptedFrom, snap.company, shared)],
    }));
  const cl = value.cover_letter;
  if (!cl) return { items, letter: null };
  const text = clean(cl.text);
  const checks = [...checkClaims(text, cl.fact_ids, shared, skills, jobNames, { headline: req.profile_header.headline, years: req.profile_header.years_experience, employer: snap.company, ad: snap.description }), ...checkLetter(text, cl.fact_ids, shared, snap.company), ...earlierCompanyCheck(text, adaptedFrom, snap.company, shared)];
  return { items, letter: { text, fact_ids: cl.fact_ids, checks, sources: sourcesFor(cl.fact_ids) } };
}

/**
 * Save what the candidate pasted back from their own AI app as unapproved drafts, with claim checks.
 * The reply must name a saved request (its request_id). It is checked against that request's stored
 * inputs, never against values from the page: same user, same job, the profile version and job wording
 * it was made from must still be current, and claims are checked only against the facts it shared.
 * Importing the same reply again creates nothing new.
 */
export async function importExternalResult(ctx: Ctx, jobId: string, raw: string, provider: string, opts: { ownKey?: boolean; hosted?: boolean; adaptedFrom?: AdaptedFrom } = {}): Promise<ImportOutcome> {
  const parsed = parseImportedResult(raw);
  if (!parsed.ok) throw new UserError(parsed.error);
  const requestId = parsed.value.request_id;
  if (!requestId) {
    throw new UserError("This reply has no request_id, so we cannot tell which request it answers. Create a request on this page, copy it to your AI app, and paste that reply.");
  }
  const req = await getHandoffRequest(ctx, requestId);
  if (!req) throw new UserError("This reply's request was not found in your account. Create a new request on this page and ask your AI app again.");
  if (req.job_id !== jobId) {
    throw new UserError(`This reply answers a request for a different job (${req.job_snapshot.title} at ${req.job_snapshot.company}). Open that job to import it.`);
  }
  const profile = await getApprovedProfile(ctx);
  if (!profile) throw new UserError("Approve your profile first.");
  const found = await getJobWithApplication(ctx, jobId);
  if (!found) throw new UserError("Job not found.");
  if (req.profile_version_id !== profile.id) {
    throw new UserError("Your profile changed after this request was made. Create a new request and ask your AI app again.");
  }
  if (jobFingerprint(req.job_snapshot) !== jobFingerprint(found.job)) {
    throw new UserError("This job was edited after this request was made. Create a new request and ask your AI app again.");
  }

  const snap = req.job_snapshot;
  const shared = req.facts;
  // A reply from the candidate's own key names the provider Job Hunter called; a pasted one, what the candidate said.
  const reportedProvider = opts.hosted ? `${provider}${HOSTED_SUFFIX}` : opts.ownKey ? `${provider}${OWN_KEY_SUFFIX}` : ["chatgpt", "claude", "gemini", "other"].includes(provider) ? provider : null;
  const common: Common = {
    binding: {
      profile_version_id: req.profile_version_id, job_fingerprint: jobFingerprint(snap), shared_fact_ids: shared.map((f) => f.id),
      package_version: req.package_version, request_id: req.id, inputs_sha256: req.inputs_sha256,
    },
    job: { title: snap.title, company: snap.company, location: snap.location },
    ...(opts.adaptedFrom ? { adapted_from: opts.adaptedFrom } : {}),
  };
  const base = {
    user_id: ctx.userId, job_id: jobId, profile_version_id: req.profile_version_id, origin: "external_ai",
    reported_provider: reportedProvider, handoff_request_id: req.id,
  };
  const rows = [];
  const { items, letter } = draftsFromReply(parsed.value, req, opts.adaptedFrom);
  if (!items.length && !letter) throw new UserError("This reply leaves your wording as it is, so there is nothing to review. Ask your AI app to reword the lines for this job.");
  if (items.length) rows.push({ ...base, kind: "cv_wording", content: { ...common, items }, claim_checks: items.flatMap((i) => i.checks) });
  if (letter) rows.push({ ...base, kind: "cover_letter", content: { ...common, ...letter }, claim_checks: letter.checks });
  // One insert for all drafts: either all are saved or none. A replay hits the one-per-request rule.
  const res = await ctx.supabase.from("document_versions").insert(rows).select("id");
  if (res.error) {
    if (res.error.code === "23505") return "already_imported";
    throw new Error("save drafts: " + res.error.message);
  }
  return "imported";
}

export const DOCUMENT_PAGE = 20;

/** A job's prepared documents, a page at a time, newest first. */
export async function listDocuments(ctx: Ctx, jobId: string, cursor?: unknown, dir?: unknown): Promise<Page<DocumentVersion>> {
  return keysetPage<DocumentVersion>("created_at", DOCUMENT_PAGE, cursor, dir, ({ or, ascending, limit }) => {
    let q = ctx.supabase.from("document_versions").select("*").eq("job_id", jobId).eq("user_id", ctx.userId);
    if (or) q = q.or(or);
    return q.order("created_at", { ascending }).order("id", { ascending }).limit(limit);
  }, "load documents");
}

/** Re-check a cover letter's final text against the profile version and facts it was prepared from. */
async function recheckLetter(ctx: Ctx, doc: DocumentVersion, text: string, factIds: string[]) {
  const pv = must(await ctx.supabase.from("profile_versions").select("data").eq("id", doc.profile_version_id).eq("user_id", ctx.userId).single(), "load profile version") as { data: unknown };
  const profile = profileDataSchema.parse(pv.data);
  const sharedIds = doc.content.binding?.shared_fact_ids;
  const shared = sharedIds ? profile.facts.filter((f) => sharedIds.includes(f.id)) : profile.facts;
  const job = doc.content.job;
  // The ad the letter answers, so this raises the same warnings the candidate has already seen.
  const ad = doc.handoff_request_id ? (await getHandoffRequest(ctx, doc.handoff_request_id))?.job_snapshot.description : undefined;
  return [...checkClaims(text, factIds, shared, profile.skills, job ? [job.company, job.title, job.location ?? ""] : [], { headline: profile.headline, years: profile.years_experience, employer: job?.company ?? "", ad }), ...checkLetter(text, factIds, shared, job?.company), ...earlierCompanyCheck(text, doc.content.adapted_from, job?.company ?? "", shared)];
}

export type ApproveOutcome = "approved" | "needs_review";

/**
 * Approve a draft. For CV wording the candidate ticks which suggestions to accept; blocked ones cannot be
 * accepted. A cover letter is always re-checked as it will be saved: if an edit raises a warning the
 * candidate has not seen, the edit is kept as the draft and they are asked to review it before approving.
 */
export async function approveDocument(ctx: Ctx, docId: string, acceptedIdx: number[], editedText?: string): Promise<ApproveOutcome> {
  if (!isUuid(docId)) throw new UserError("Document not found.");
  const doc = maybe(await ctx.supabase.from("document_versions").select("*").eq("id", docId).eq("user_id", ctx.userId).maybeSingle(), "load document") as DocumentVersion | null;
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
  // How much the candidate rewrote the draft: a number only, never either text.
  if ("text" in doc.content && "text" in content) {
    const signal = draftEditSignal("cover letter", doc.content.text, content.text);
    if (signal) await recordLearning(ctx, null, [signal]);
  }
  return "approved";
}

/**
 * The candidate says whether they used this approved document in their application.
 * Only that one version changes; nothing is inferred from "Submitted".
 */
export async function setDocumentUsed(ctx: Ctx, docId: string, used: boolean) {
  if (!isUuid(docId)) throw new UserError("Document not found.");
  // The label and the history entry change together; setting the same value again logs nothing.
  const res = await ctx.supabase.rpc("set_document_used", { p_document_id: docId, p_used: used });
  if (res.error) {
    if (/document not found/.test(res.error.message)) throw new UserError("Document not found.");
    if (/approve this document first/.test(res.error.message)) throw new UserError("Approve this document first.");
    throw new Error("update document use: " + res.error.message);
  }
}

export function renderDocumentText(doc: DocumentVersion, currentTitle: string, currentCompany: string) {
  const jobTitle = doc.content.job?.title ?? currentTitle;
  const company = doc.content.job?.company ?? currentCompany;
  // Older documents did not record the job's details; say so rather than present today's details as history.
  const unrecorded = doc.content.job ? "" : " (the job as it is listed now; its details when this was prepared were not recorded)";
  const head = `${doc.kind === "cover_letter" ? "Cover letter" : "CV wording changes"} for ${jobTitle} at ${company}${unrecorded}\n` +
    `Status: ${doc.usage_label === "submitted" ? "You marked this as used in your application" : "Prepared (you have not marked it as used)"}\n` +
    `Generated with: ${doc.origin === "external_ai" ? aiSource(doc.reported_provider, "the candidate's") : "manual"}\n\n`;
  const c = doc.content;
  if ("text" in c) return head + c.text + "\n";
  const accepted = c.accepted ?? [];
  return head + accepted.map((i, n) => `${n + 1}. ${c.items[i].proposed}\n   (replaces: ${c.items[i].original || "new line"})`).join("\n\n") + "\n";
}

/** The accepted lines of an approved CV wording sheet, as changes to apply to its profile version. */
export function acceptedChanges(doc: DocumentVersion): WordingChange[] {
  if (doc.kind !== "cv_wording" || doc.status !== "approved" || !("items" in doc.content)) return [];
  const c = doc.content;
  return (c.accepted ?? []).filter((i) => c.items[i]).map((i) => ({ original: c.items[i].original, proposed: c.items[i].proposed, fact_ids: c.items[i].fact_ids }));
}

/**
 * The complete CV for one approved wording sheet: the profile version it was prepared from, with
 * its accepted lines applied. Later profile edits never change it.
 */
export async function cvForDocument(ctx: Ctx, doc: DocumentVersion): Promise<{ cv: CvDocument; profileVersion: number }> {
  const pv = maybe(await ctx.supabase.from("profile_versions").select("data, version").eq("id", doc.profile_version_id).eq("user_id", ctx.userId).maybeSingle(), "load profile version") as { data: unknown; version: number } | null;
  if (!pv) throw new UserError("The profile this was prepared from no longer exists.");
  return { cv: assembleCv(profileDataSchema.parse(pv.data), acceptedChanges(doc)), profileVersion: pv.version };
}
