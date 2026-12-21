import { z } from "zod";
import { BoardError, GOOGLE_ALERT_FEED, PROVIDERS, companyFromBoard, fetchBoard, fetchDescription, fetchHimalayasDescription, parseBoardInput, summaryOf, type FeedProvider, type Fetcher, type Posting, type SourceProvider } from "@/lib/sources/boards";
import { CHANNELS, channelByUrl } from "@/lib/sources/channels";
import { readSource, sourceRoles } from "@/lib/sources/read";
import { safeFeedUrl } from "@/lib/url";
import { keysetPage } from "./paging";
import { UserError, isUuid, maybe, must, type Ctx } from "./types";
import type { Application, Job } from "./applications";
import { getApprovedProfile } from "./profile";
import { MATCH_METHOD, matchPosting, rolesFor, titleHasRole, type Match, type MatchLevel } from "@/lib/fit/match";
import { cityCondition, exactLike, type QuickFilters } from "@/lib/sources/job-filters";
import { fitPct, homeCurrency, payKey, postingText, type SortKey } from "@/lib/fit/order";
import { trackEvent } from "@/lib/analytics-server";

/** Job discovery from employers' public boards and job feeds. Off unless JOB_SOURCES_ENABLED=1. */
export const sourcesEnabled = () => process.env.JOB_SOURCES_ENABLED === "1";
export const FEED_PAGE = 50;

export type JobSource = {
  id: string; user_id: string; provider: SourceProvider; board: string; company: string; feed_url: string | null; created_at: string;
  last_checked_at: string | null; check_open: boolean; last_status: "ok" | "not_found" | "failed" | null;
  last_error: string | null; last_found: number | null;
};
export type FoundJob = {
  id: string; user_id: string; source_id: string | null; from_catalog: boolean; source_type: "catalog" | "inbound_email" | "extension_clip" | "manual"; catalog_job_id: string | null; external_id: string; title: string; company: string;
  location: string | null; workplace: "remote" | "hybrid" | "onsite" | null; employment_type: string | null;
  department: string | null; compensation: string | null; url: string; summary: string;
  published_at: string | null; first_seen_at: string; last_seen_at: string; gone_at: string | null;
  dismissed_at: string | null; saved_job_id: string | null;
  match: Match | null; match_level: MatchLevel | null; match_profile_version: string | null;
  /** Fit % and pay, worked out with the match (null until then, or when nothing could be read). */
  fit_pct: number | null; pay_currency: string | null; pay_year_max: number | null; pay_home: boolean | null;
  /** Sort keys the database keeps from them: fit % or -1, and pay in the candidate's currency, then other currencies, then 0. */
  fit_rank: number; pay_rank: number;
  /** The catalog's full text of the posting, when it came from the catalog (listFound only). */
  catalog_jobs?: { details: string } | null;
};

const addInput = z.object({
  board: z.string().trim().min(1, "Paste the company's careers link.").max(500),
  company: z.string().trim().max(200).optional().default(""),
});

function dbMessage(message: string): string | null {
  if (message.includes("source limit reached")) return "You can follow up to 20 job boards. Remove one to add another.";
  if (message.includes("feed limit reached")) return "You can follow up to 20 channels and alerts. Remove one to add another.";
  if (message.includes("checked recently")) return "This was checked in the last 10 minutes. Try again shortly.";
  if (message.includes("account is being deleted")) return "Your account is being deleted, so nothing new can be saved.";
  if (message.includes("source not found") || message.includes("found job not found")) return "That item no longer exists.";
  return null;
}
function fail(what: string, message: string): never {
  const friendly = dbMessage(message);
  if (friendly) throw new UserError(friendly);
  throw new Error(`${what}: ${message}`);
}

async function addFeed(ctx: Ctx, f: { provider: "rss" | "himalayas"; url: string; name: string }): Promise<JobSource> {
  const res = await ctx.supabase.rpc("add_feed_source", { p_provider: f.provider, p_feed_url: f.url, p_name: f.name });
  if (res.error) fail("add feed", res.error.message);
  return res.data as JobSource;
}

/** Follow a ready-made channel and read it now. If its site cannot be read right now, the channel is kept and tried again daily. */
export async function followChannel(ctx: Ctx, channelId: string, fetcher?: Fetcher) {
  const channel = CHANNELS.find((c) => c.id === channelId);
  if (!channel) throw new UserError("That channel does not exist.");
  const source = await addFeed(ctx, { ...channel, name: `${channel.name} (${channel.site})` });
  const roles = sourceRoles(await getApprovedProfile(ctx));
  return { source, roles, result: await checkSource(ctx, source.id, fetcher) };
}

/** After the candidate's roles change, read the ready-made channels again for the new ones. Any read in the last 10 minutes waits for the next check. */
export async function recheckChannels(ctx: Ctx, fetcher?: Fetcher) {
  const channels = (await listSources(ctx)).filter((s) => channelByUrl(s.feed_url));
  await Promise.all(channels.map((s) => checkSource(ctx, s.id, fetcher).catch((e) => {
    if (!(e instanceof UserError)) console.error("[recheck channels]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");
  })));
}

/**
 * Follow a feed from a link the candidate copied, normally their Google Alert's RSS link, and
 * read it now. A new one that cannot be read is not kept, so a wrong link leaves nothing behind.
 */
export async function followFeed(ctx: Ctx, input: { url: string; name?: string }, fetcher?: Fetcher) {
  const safe = safeFeedUrl(input.url);
  if (!safe.ok) throw new UserError(safe.error);
  const u = new URL(safe.url);
  const google = safe.url.startsWith(GOOGLE_ALERT_FEED);
  if (!google && /(^|\.)google\.[a-z.]+$/.test(u.hostname)) {
    throw new UserError("That is a Google page, not the alert's RSS link. The link to copy starts with https://www.google.com/alerts/feeds/");
  }
  const before = maybe(await ctx.supabase.from("job_sources").select("*").eq("user_id", ctx.userId).eq("feed_url", safe.url).maybeSingle(), "find feed") as JobSource | null;
  if (before) throw new UserError(`You already follow this feed (${before.company}).`);
  const name = google ? `Google Alert: ${input.name?.trim().slice(0, 150) || "my search"}` : u.hostname.replace(/^www\./, "");
  const source = await addFeed(ctx, { provider: "rss", url: safe.url, name });
  try {
    return { source, google, result: await checkSource(ctx, source.id, fetcher) };
  } catch (e) {
    await removeSource(ctx, source.id);
    throw e;
  }
}

/** Follow a company's board, from a careers link (Greenhouse, Lever or Ashby) or "provider:board". */
export async function addSource(ctx: Ctx, input: z.input<typeof addInput>): Promise<JobSource> {
  const parsed = addInput.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const where = parseBoardInput(parsed.data.board);
  if (!where) {
    throw new UserError("That link is not a Greenhouse, Lever or Ashby job board. Paste the link of the company's careers page on one of those, for example https://jobs.lever.co/company.");
  }
  const company = parsed.data.company || companyFromBoard(where.board);
  const res = await ctx.supabase.rpc("add_job_source", { p_provider: where.provider, p_board: where.board, p_company: company });
  if (res.error) fail("add source", res.error.message);
  return res.data as JobSource;
}

export async function listSources(ctx: Ctx): Promise<JobSource[]> {
  const res = await ctx.supabase.from("job_sources").select("*").eq("user_id", ctx.userId).order("company").order("id");
  return must(res, "list sources") as JobSource[];
}

export async function removeSource(ctx: Ctx, sourceId: string) {
  if (!isUuid(sourceId)) throw new UserError("That item no longer exists.");
  const res = await ctx.supabase.from("job_sources").delete().eq("id", sourceId).eq("user_id", ctx.userId);
  if (res.error) fail("remove source", res.error.message);
}

/** Postings as record_source_fetch stores them (descriptions cut to a short summary). */
export const postingRows = (postings: Posting[]) => postings.map((p) => ({
  external_id: p.external_id, title: p.title, company: p.company, location: p.location, workplace: p.workplace,
  employment_type: p.employment_type, department: p.department, compensation: p.compensation, url: p.url,
  summary: summaryOf(p.description), published_at: p.published_at, expires_at: p.expires_at ?? null,
}));

/**
 * Read a board now and record what it lists. At most once per board every 10 minutes; the claim
 * comes first, so two clicks cannot both read the board.
 */
export async function checkSource(ctx: Ctx, sourceId: string, fetcher?: Fetcher) {
  if (!isUuid(sourceId)) throw new UserError("That item no longer exists.");
  const claim = await ctx.supabase.rpc("claim_source_check", { p_source: sourceId });
  if (claim.error) fail("claim check", claim.error.message);
  const source = claim.data as JobSource;
  let postings: Posting[];
  try {
    const roles = source.feed_url ? sourceRoles(await getApprovedProfile(ctx)) : "";
    postings = await readSource(source, roles, fetcher);
  } catch (e) {
    const err = e instanceof BoardError ? e : new BoardError("failed", "Could not be read.");
    const rec = await ctx.supabase.rpc("record_source_failure", { p_source: source.id, p_status: err.status, p_error: err.message });
    if (rec.error) fail("record failure", rec.error.message);
    throw new UserError(`${source.company}: ${err.message}`);
  }
  const rec = await ctx.supabase.rpc("record_source_fetch", { p_source: source.id, p_postings: postingRows(postings) });
  if (rec.error) fail("record fetch", rec.error.message);
  return rec.data as { added: number; gone: number; listed: number };
}

export type FeedFilter = Partial<QuickFilters> & { sort?: SortKey; q?: string; /** A followed board's id, or "catalog" for Job Hunter's company list. */ source?: string; show?: "open" | "saved" | "dismissed" | "gone"; match?: MatchLevel | "fits" };

const MATCH_BATCH = 500;
const MATCH_ROUNDS = 4;

/**
 * Bring stored matches up to date with the approved profile: postings never matched, matched
 * against an older profile or by older rules (MATCH_METHOD), or changed since. Fit % and pay are
 * worked out with them, and again for postings matched elsewhere without them (the scheduled board check). Up to 2,000 a call (the per-candidate maximum is
 * 20 boards × 500); returns how many are still stale. Without an approved profile, does nothing.
 */
export async function refreshMatches(ctx: Ctx, known?: Awaited<ReturnType<typeof getApprovedProfile>>): Promise<{ profileVersion: string | null; stale: number; updated: number }> {
  // The caller may pass the approved profile it already loaded (null: there is none), saving a round trip.
  const profile = known === undefined ? await getApprovedProfile(ctx) : known;
  if (!profile) return { profileVersion: null, stale: 0, updated: 0 };
  // Roles from the preferences, or the headline when none are chosen (as for jobs for you).
  const prefs = { ...profile.preferences, desired_roles: rolesFor(profile.preferences, profile.data) };
  const staleQuery = () => ctx.supabase.from("found_jobs")
    .select("id, title, company, location, workplace, compensation, department, summary, catalog_jobs(details)", { count: "exact" })
    .eq("user_id", ctx.userId)
    .or(`match_profile_version.is.null,match_profile_version.neq.${profile.id},match->>method.neq.${MATCH_METHOD},fit_profile_version.is.null,fit_profile_version.neq.${profile.id}`);
  const home = homeCurrency(profile.preferences);
  let updated = 0;
  for (let round = 0; round < MATCH_ROUNDS; round++) {
    const res = await staleQuery().order("id").limit(MATCH_BATCH);
    if (res.error) throw new Error("load matches: " + res.error.message);
    const rows = res.data ?? [];
    if (rows.length === 0) return { profileVersion: profile.id, stale: 0, updated };
    const items = rows.map((r) => {
      // The posting's text for the skills check: the catalog's copy, else what is kept here.
      const row = r as unknown as Pick<FoundJob, "title" | "company" | "location" | "workplace" | "compensation" | "department" | "summary"> & { catalog_jobs: { details: string } | null };
      const text = postingText(row);
      const m = matchPosting({ ...row, text }, profile.data, prefs);
      // The fit check reads the candidate's own preferences, as the card's full check does.
      const fit = fitPct(profile.data, profile.preferences, { title: row.title, company: row.company, location: row.location, description: text });
      return { id: r.id, level: m.level, match: m, fit, ...payKey(row.compensation, home) };
    });
    const rec = await ctx.supabase.rpc("record_matches", { p_profile_version: profile.id, p_items: items });
    if (rec.error) fail("record matches", rec.error.message);
    updated += items.length;
  }
  const left = await staleQuery().limit(1);
  return { profileVersion: profile.id, stale: left.count ?? 0, updated };
}

/** The columns each order reads, best first; ties go to the newest, then by id. */
export const SORT_COLUMNS: Record<SortKey, ("fit_rank" | "pay_rank" | "first_seen_at")[]> = {
  fit: ["fit_rank", "first_seen_at"],
  pay: ["pay_rank", "fit_rank", "first_seen_at"],
  newest: ["first_seen_at"],
};

/** Found postings, best fit first unless another order is chosen, 50 a page. Search matches title, company, location or department. */
export async function listFound(ctx: Ctx, filter: FeedFilter, cursor?: string, dir?: "older" | "newer") {
  const term = (filter.q ?? "").replace(/[^\p{L}\p{N} +#.&/-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const search = term ? ["title", "company", "location", "department"].map((c) => `${c}.ilike.${JSON.stringify(`%${term}%`)}`).join(",") : null;
  const cities = cityCondition(filter.city ?? []);
  const since = new Date(Date.now() - (filter.days ?? 0) * 86_400_000).toISOString();
  const cols = SORT_COLUMNS[filter.sort ?? "fit"];
  return keysetPage<FoundJob>(cols, FEED_PAGE, cursor, dir, ({ or, ascending, limit }) => {
    // With the catalog's full text, for the fit check on each card.
    let q = ctx.supabase.from("found_jobs").select("*, catalog_jobs(details)").eq("user_id", ctx.userId);
    const show = filter.show ?? "open";
    if (show === "open") q = q.is("dismissed_at", null).is("gone_at", null).is("saved_job_id", null);
    if (show === "saved") q = q.not("saved_job_id", "is", null);
    if (show === "dismissed") q = q.not("dismissed_at", "is", null);
    if (show === "gone") q = q.not("gone_at", "is", null);
    if (filter.source === "catalog") q = q.eq("from_catalog", true);
    else if (filter.source && isUuid(filter.source)) q = q.eq("source_id", filter.source);
    if (filter.match === "fits") q = q.in("match_level", ["meets", "partly"]);
    else if (filter.match) q = q.eq("match_level", filter.match);
    if (filter.mode) q = q.eq("workplace", filter.mode);
    if (filter.days) q = q.gte("first_seen_at", since);
    if (filter.company) q = q.ilike("company", exactLike(filter.company));
    // One `or` parameter: the page boundary, the search and the cities must all hold.
    const groups = [or, search, cities].filter((g): g is string => Boolean(g));
    if (groups.length > 1) q = q.or(`and(${groups.map((g) => `or(${g})`).join(",")})`);
    else if (groups.length === 1) q = q.or(groups[0]);
    for (const col of cols) q = q.order(col, { ascending });
    return q.order("id", { ascending }).limit(limit);
  }, "found jobs");
}

export async function dismissFound(ctx: Ctx, foundId: string, dismissed: boolean) {
  if (!isUuid(foundId)) throw new UserError("That item no longer exists.");
  const res = await ctx.supabase.rpc("dismiss_found_job", { p_found: foundId, p_dismissed: dismissed });
  if (res.error) fail("dismiss", res.error.message);
}

/** A change of this many points, or between scored and open to check, is worth noting. */
export const DRIFT_POINTS = 15;

/** What changed between the list's fit % and the full description's: null when nothing worth noting. Numbers and labels only. */
export function scoreDrift(before: number | null, after: number | null, provider: string): Record<string, string | number> | null {
  if (before === null && after === null) return null;
  if (before !== null && after !== null && Math.abs(after - before) < DRIFT_POINTS) return null;
  return {
    provider, delta: before !== null && after !== null ? after - before : 0,
    before: before === null ? "open" : "scored", after: after === null ? "open" : "scored",
  };
}

/**
 * When the full description read on saving scores the job differently from the list, note by how
 * much and on which kind of board (never the job's text or title), so boards whose list text
 * misleads the score show up. Never stops the save.
 */
async function noteScoreDrift(ctx: Ctx, listed: number | null, description: string, job: { title: string; company: string; location: string | null }, provider: string) {
  try {
    const profile = await getApprovedProfile(ctx);
    if (!profile) return;
    const now = fitPct(profile.data, profile.preferences, { title: job.title, company: job.company, location: job.location, description });
    const drift = scoreDrift(listed, now, provider);
    if (drift) await trackEvent(ctx, "match_score_drift", drift);
  } catch { /* only a measure */ }
}

/**
 * Save a posting to the tracker as a Saved card. Re-reads the board for the full description
 * (only a summary is kept); if that fails, the summary is used and the candidate can paste the
 * rest. Saving twice returns the same job.
 */
export async function saveFound(ctx: Ctx, foundId: string, fetcher?: Fetcher): Promise<{ job: Job; application: Application; created: boolean; full: boolean }> {
  if (!isUuid(foundId)) throw new UserError("That item no longer exists.");
  const found = maybe(await ctx.supabase.from("found_jobs")
    .select("*, job_sources(provider, board, company), catalog_jobs(catalog_companies(provider, board, company))")
    .eq("id", foundId).eq("user_id", ctx.userId).maybeSingle(), "found job") as
    (FoundJob & {
      job_sources: { provider: SourceProvider; board: string; company: string } | null;
      catalog_jobs: { catalog_companies: { provider: FeedProvider; board: string; company: string } | null } | null;
    }) | null;
  if (!found) throw new UserError("That item no longer exists.");
  // Where the posting came from: a board the candidate follows, or Job Hunter's company list.
  const origin = found.job_sources ?? found.catalog_jobs?.catalog_companies ?? null;
  let description: string | null = null;
  // Other feeds carry only a summary.
  if (!found.saved_job_id && origin && origin.provider !== "rss") {
    try {
      const text = origin.provider === "himalayas"
        ? await fetchHimalayasDescription(found.external_id, fetcher)
        : await fetchDescription(origin.provider, origin.board, origin.company, found.external_id, fetcher);
      description = text?.slice(0, 30000) ?? null;
    } catch {
      description = null;
    }
  }
  const res = await ctx.supabase.rpc("save_found_job", {
    p_found: found.id,
    p_description: description ?? `${found.summary}\n\nFull description: ${found.url}`.trim(),
    p_location: null,
    p_compensation: null,
  });
  if (res.error) fail("save found job", res.error.message);
  const out = res.data as { job: Job; application: Application; created: boolean };
  if (description !== null && out.created && origin) await noteScoreDrift(ctx, found.fit_pct, description, found, origin.provider);
  return { ...out, full: description !== null };
}

export type WatchResult = { company: string } & (
  | { found: "list" }
  | { found: "board"; name: string; sourceId: string; jobs: number; forRoles: number }
  | { found: "none" }
  | { found: "error"; message: string });

export const WATCH_MAX = 5;
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Names a company's board is likely to have: "Acme Labs Pvt Ltd" → acmelabs, acme-labs. */
export function boardNames(company: string): string[] {
  const words = company.toLowerCase().replace(/\b(pvt|private|ltd|limited|inc|llp|llc|corp|gmbh)\b\.?/g, " ").replace(/&/g, " and ").split(/[^a-z0-9]+/).filter(Boolean);
  return [...new Set([words.join(""), words.join("-")])].filter(Boolean);
}

/**
 * Companies the candidate names, without any links: each is looked up on Job Hunter's own list,
 * then as a public Greenhouse, Lever or Ashby board of that name, which is followed when it has
 * open jobs. `roles` only counts matching titles for the answer.
 */
export async function watchCompanies(ctx: Ctx, input: { companies: string; roles: string }, fetcher?: Fetcher): Promise<WatchResult[]> {
  const names = [...new Map(input.companies.split(/[,;\n]/).map((s) => s.trim().slice(0, 100)).filter((s) => squash(s)).map((s) => [squash(s), s])).values()];
  if (names.length === 0) throw new UserError("Type at least one company.");
  if (names.length > WATCH_MAX) throw new UserError(`Look up at most ${WATCH_MAX} companies at a time.`);
  const listed = must(await ctx.supabase.from("catalog_companies").select("company").eq("active", true), "company list") as { company: string }[];
  const onList = new Set(listed.map((c) => squash(c.company)));
  return Promise.all(names.map(async (company): Promise<WatchResult> => {
    if (onList.has(squash(company))) return { company, found: "list" };
    const tries = boardNames(company).flatMap((board) => PROVIDERS.map((provider) => ({ provider, board })));
    const read = await Promise.all(tries.map(async (t) => {
      try { return { ...t, jobs: await fetchBoard(t.provider, t.board, company, fetcher, { light: true }) }; } catch { return null; }
    }));
    const best = read.filter((r) => r !== null && r.jobs.length > 0).sort((a, b) => b!.jobs.length - a!.jobs.length)[0];
    if (!best) return { company, found: "none" };
    try {
      const name = best.jobs[0].company || company;
      const source = await addSource(ctx, { board: `${best.provider}:${best.board}`, company: name });
      // Already followed and read in the last 10 minutes: its jobs are there.
      if (!source.last_checked_at) await checkSource(ctx, source.id, fetcher);
      return { company, found: "board", name: source.company, sourceId: source.id, jobs: best.jobs.length, forRoles: best.jobs.filter((p) => titleHasRole(p.title, input.roles)).length };
    } catch (e) {
      if (e instanceof UserError) return { company, found: "error", message: e.message };
      throw e;
    }
  }));
}

export const SOURCE_PROVIDERS = PROVIDERS;
