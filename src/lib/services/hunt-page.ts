import "server-only";
import { findBestDonorPackage, skillsIn, type DonorMatch, type DonorPackage } from "@/lib/fit/match";
import { fitPct, homeCurrency, payKey } from "@/lib/fit/order";
import type { Preferences, ProfileData } from "@/lib/profile";
import { safeEmployerUrl } from "@/lib/url";
import { getJobWithApplication, moveStage, type Application, type Job } from "./applications";
import { CANDIDATE_COLUMNS, listDonors, listFitting, listUnpreparedJobs, rankCandidates, reusableLines, type Candidate, type HuntSort } from "./hunt";
import type { SavedAnswer } from "./prep";
import { lowerNote, rulesFor, type SortRule } from "@/lib/sort-rules";
import { listSortRules } from "./sort-rules";
import { UserError, type Ctx, type Stage } from "./types";

/** What the Hunt page shows: jobs still to prepare, packages to review, and counts of what is under way. */

/** Matches shown at once, best first; the rest stay on Jobs. */
export const QUEUE_SHOWN = 20;
const READY_SHOWN = 50;

type FoundRow = Candidate & {
  location: string | null; url: string; saved_job_id: string | null; from_catalog: boolean;
  source_type: string; job_sources: { provider: string } | null;
};
export type QueueItem = {
  /** Set for a posting Job Hunter found; a job the candidate added themselves has only `jobId`. */
  foundId: string | null;
  /** Set once the job is on the tracker. */
  jobId: string | null;
  title: string; company: string; location: string | null; url: string | null;
  source: string;
  match: Candidate["match"];
  /** An earlier package alike enough to start from. */
  donorPackage: DonorMatch | null;
  /** "Sorted lower: Swiggy" when one of the candidate's rules moved it down. */
  lowered: string | null;
  /** Fit % against the approved profile; null when no requirements could be checked or there is no approved profile. */
  fitPct: number | null;
  /** The posted pay as written, and its currency when it is not the candidate's own. */
  pay: string | null; payForeign: string | null;
};

/** Where a posting came from, in the candidate's words. */
export function sourceBadge(r: Pick<FoundRow, "from_catalog" | "source_type" | "job_sources">): string {
  if (r.from_catalog) return "Catalog";
  if (r.source_type === "extension_clip") return "Shared";
  if (r.source_type === "inbound_email" || r.job_sources?.provider === "rss") return "RSS alert";
  return r.job_sources ? "Company board" : "Shared";
}

/** Packages in Ready or Applied with wording that still fits the profile, with the skills their postings mention. No AI is used. */
async function donorPackages(ctx: Ctx, profile: Pick<ProfileData, "skills" | "facts">): Promise<DonorPackage[]> {
  return (await listDonors(ctx)).filter((d) => reusableLines(d, profile.facts).length > 0).map((d) => ({
    applicationId: d.applicationId, company: d.job.company, title: d.job.title, approved: d.wording?.status === "approved",
    skills: skillsIn(`${d.job.title}\n${d.job.description}`, profile.skills),
  }));
}

/**
 * Jobs not prepared yet, best first: postings that fit the approved profile (the same list a batch
 * picks from), then jobs the candidate saved themselves that have no drafts. With `similarFor`, each
 * also names the earlier package most like it, if one is close enough to adapt.
 */
export async function listQueue(ctx: Ctx, profileVersionId: string | null, similarFor?: Pick<ProfileData, "skills" | "facts">,
  opts: { sort?: HuntSort; fitFor?: { data: ProfileData; preferences: Preferences } | null } = {}): Promise<{ items: QueueItem[]; matches: number }> {
  const sort = opts.sort ?? "fit";
  // The candidate's "sort lower" rules are only a convenience: without them, fit alone orders the list.
  const [{ found: rows, unprepared }, rules] = await Promise.all([
    profileVersionId
      ? listFitting<FoundRow>(ctx, profileVersionId, { withKey: true, sort, columns: `${CANDIDATE_COLUMNS}, url, saved_job_id, from_catalog, source_type, job_sources(provider)` })
      : listUnpreparedJobs(ctx, true).then((unprepared) => ({ found: [] as FoundRow[], unprepared })),
    listSortRules(ctx).catch((e) => { console.error("[sort rules]", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return [] as SortRule[]; }),
  ]);
  const found = rankCandidates(rows, rules, sort);
  const home = homeCurrency(opts.fitFor?.preferences ?? { salary_preference: "" });
  const foreign = (pay: string | null) => { const k = payKey(pay, home); return k.pay_home === false ? k.pay_currency : null; };
  const listed = new Set(found.map((f) => f.saved_job_id));
  const own = unprepared.filter((id) => !listed.has(id)).slice(0, QUEUE_SHOWN);
  const jobs = own.length
    ? await ctx.supabase.from("jobs").select("id, title, company, location, source_url, description, compensation").eq("user_id", ctx.userId).in("id", own).order("created_at", { ascending: false })
    : { data: [], error: null };
  if (jobs.error) throw new Error("load saved jobs: " + jobs.error.message);
  // Only a convenience: if the earlier packages cannot be read, the queue still shows.
  const donors = similarFor ? await donorPackages(ctx, similarFor).catch((e) => {
    console.error("[similar packages]", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return [];
  }) : [];
  const donorFor = (title: string, skills: () => string[]) => (donors.length ? findBestDonorPackage({ title, skills: skills() }, donors) : null);
  return {
    matches: found.length,
    items: [
      ...found.slice(0, QUEUE_SHOWN).map((f): QueueItem => ({
        foundId: f.id, jobId: f.saved_job_id, title: f.title, company: f.company, location: f.location, url: f.url, source: sourceBadge(f), match: f.match,
        donorPackage: donorFor(f.title, () => f.match?.skills ?? []),
        lowered: lowerNote(rulesFor(f, rules)),
        fitPct: f.fit_pct ?? null, pay: f.compensation ?? null, payForeign: f.pay_home === false ? f.pay_currency ?? null : null,
      })),
      ...(jobs.data ?? []).map((j): QueueItem => ({
        foundId: null, jobId: j.id, title: j.title, company: j.company, location: j.location, url: j.source_url, source: "Shared", match: null,
        donorPackage: donorFor(j.title, () => skillsIn(`${j.title}\n${j.description}`, similarFor!.skills)), lowered: null,
        // A job the candidate added has no stored fit, so it is checked here (a few at most).
        fitPct: opts.fitFor ? fitPct(opts.fitFor.data, opts.fitFor.preferences, { title: j.title, company: j.company, location: j.location, description: j.description ?? "" }) : null,
        pay: j.compensation ?? null, payForeign: foreign(j.compensation),
      })),
    ],
  };
}

export type ReadyItem = { application: Application; job: Pick<Job, "id" | "title" | "company" | "location" | "source_url">; drafts: number; approved: number };

/** Applications in Ready, most recently changed first. */
export async function listReady(ctx: Ctx): Promise<{ items: ReadyItem[]; total: number }> {
  const res = await ctx.supabase.from("applications")
    .select("*, job:jobs!inner(id, title, company, location, source_url, document_versions(status))", { count: "exact" })
    .eq("user_id", ctx.userId).eq("stage", "preparing")
    .order("updated_at", { ascending: false }).order("id").limit(READY_SHOWN);
  if (res.error) throw new Error("load ready: " + res.error.message);
  const items = ((res.data ?? []) as unknown as (Application & { job: ReadyItem["job"] & { document_versions: { status: string }[] } })[]).map(({ job, ...application }) => ({
    application, job,
    drafts: job.document_versions.filter((d) => d.status === "draft").length,
    approved: job.document_versions.filter((d) => d.status === "approved").length,
  }));
  return { items, total: res.count ?? items.length };
}

/** How many applications there are in all, in any stage. */
export async function countApplications(ctx: Ctx): Promise<number> {
  const res = await ctx.supabase.from("applications").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId);
  if (res.error) throw new Error("count applications: " + res.error.message);
  return res.count ?? 0;
}

/** The job's card, if it is still in the stage the page showed; another tab may have moved it on. */
export async function cardIn(c: Ctx, jobId: string, stage: Stage): Promise<string> {
  const app = (await getJobWithApplication(c, jobId))?.application;
  if (app?.stage !== stage) throw new UserError("That job has moved on. Find it on Track.");
  return app.id;
}

/** The candidate says they applied: a Ready card moves to Applied, dated now. */
export async function markApplied(ctx: Ctx, jobId: string) {
  return moveStage(ctx, await cardIn(ctx, jobId, "preparing"), "applied");
}

/** Answers to check first, then the rest, each by question. */
export const reviewOrder = (answers: SavedAnswer[]) =>
  [...answers].sort((a, b) => (a.confidence === b.confidence ? a.question.localeCompare(b.question) : a.confidence === "inferred" ? -1 : 1));

/** A link safe to show, or null. */
export const safeLink = (url: string | null) => {
  const check = url ? safeEmployerUrl(url) : null;
  return check?.ok ? check.url : null;
};
