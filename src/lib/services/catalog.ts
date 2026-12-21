import type { SupabaseClient } from "@supabase/supabase-js";
import { matchPosting, rolesFor, titleHasRole, type Match, type PostingFacts } from "@/lib/fit/match";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { BoardError, fetchBoard, fetchDescription, type FeedProvider, type Fetcher, type Posting } from "@/lib/sources/boards";
import { fitText } from "@/lib/fit/score";
import { postingRows } from "./sources";
import type { Ctx } from "./types";

export { titleHasRole };

/**
 * Jobs for you. Job Hunter keeps a list of hiring companies (catalog_companies) and reads their
 * public job boards once a day. Postings with a role the candidate wants, or a related role that
 * asks for their skills, and that nothing in their preferences rules out, are copied into the
 * candidate's own list of found jobs, so they need not follow any board. Matching is the same
 * explained, rule-based check as for followed boards (src/lib/fit/match.ts).
 */

export type CatalogInputs = {
  profile_version: string;
  data: unknown;
  preferences: unknown;
  postings: (PostingFacts & { id: string })[];
};

/** At most this many jobs are delivered to one candidate in one go (the database caps a call at 200). */
export const DELIVER_MAX = 200;

/**
 * A related title, with every word of a wanted role but not as one phrase (Product Marketing
 * Manager, Manager of Product Operations for Product Manager), is picked only when the posting
 * mentions at least this many of the candidate's skills.
 */
export const RELATED_MIN_SKILLS = 3;

const isRemote = (p: PostingFacts) => p.workplace === "remote" || /\b(remote|anywhere|worldwide|global)\b/i.test(p.location ?? "");

/**
 * Postings worth a closer look, from title and place alone: the title has a wanted role or a
 * related one, and the place is the candidate's own or remote (anywhere in the world). Their text
 * is then read for the skills check.
 */
export function shortlist(inputs: CatalogInputs): string[] {
  const profile = profileDataSchema.parse(inputs.data);
  const prefs = { ...preferencesSchema.parse(inputs.preferences ?? {}), desired_roles: rolesFor(inputs.preferences, inputs.data) };
  if (!prefs.desired_roles) return [];
  return inputs.postings.filter((p) => {
    const m = matchPosting(p, profile, prefs);
    return m.level !== "misses" && (m.criteria[0].result === "meets" || titleHasRole(p.title, prefs.desired_roles)) && placeSuits(p, m);
  }).map((p) => p.id);
}

/** The place must suit the candidate: their own place, or remote anywhere (eligibility shown as to check). */
function placeSuits(p: PostingFacts, match: Match): boolean {
  const where = match.criteria.find((c) => c.topic === "Location");
  if (where?.result === "meets") return true;
  return where?.result === "unknown" && isRemote(p);
}

/**
 * Which catalog postings to give a candidate. A title with a wanted role (as a phrase) is picked;
 * a related title (every word of the role, not as a phrase) only when the posting mentions at
 * least three of the candidate's skills, and it is shown as related. The place must suit them and
 * nothing in their preferences may rule it out. Full matches first, then their own place before
 * remote elsewhere, then the most skills mentioned, then newest (inputs come newest first).
 */
export function pickForCandidate(inputs: CatalogInputs, texts: Map<string, string> = new Map()): { id: string; level: Match["level"]; match: Match }[] {
  const profile = profileDataSchema.parse(inputs.data);
  const prefs = { ...preferencesSchema.parse(inputs.preferences ?? {}), desired_roles: rolesFor(inputs.preferences, inputs.data) };
  if (!prefs.desired_roles) return [];
  const picked: { p: (typeof inputs.postings)[number]; i: number; match: Match }[] = [];
  inputs.postings.forEach((p, i) => {
    const match = matchPosting({ ...p, text: texts.get(p.id) ?? p.text ?? null }, profile, prefs);
    if (match.level === "misses" || !placeSuits(p, match)) return;
    // The role as a phrase is enough, whatever the seniority ("Product Manager II" for "Senior Product Manager", shown as partly).
    if (titleHasRole(p.title, prefs.desired_roles)) { picked.push({ p, i, match }); return; }
    if (match.criteria[0].result !== "meets") return;
    const skills = match.skills ?? [];
    if (skills.length < RELATED_MIN_SKILLS) return;
    const criteria = match.criteria.map((c, k) => (k === 0 ? { ...c, result: "partly" as const, note: `Related to a role you want, not the same title. Picked because it asks for ${skills.length} of your skills.` } : c));
    picked.push({ p, i, match: { ...match, criteria, level: "partly" } });
  });
  const rank = (l: Match["level"]) => (l === "meets" ? 0 : 1);
  const local = (m: Match) => (m.criteria[1].result === "meets" ? 0 : 1);
  return picked
    .sort((a, b) => rank(a.match.level) - rank(b.match.level) || local(a.match) - local(b.match)
      || (b.match.skills?.length ?? 0) - (a.match.skills?.length ?? 0) || a.i - b.i)
    .slice(0, DELIVER_MAX)
    .map(({ p, match }) => ({ id: p.id, level: match.level, match }));
}

/** At most this many shortlisted postings have their text read for one candidate. */
const TEXT_MAX = 800;
const TEXT_CHUNK = 100;

/** Read the text of shortlisted postings, `TEXT_CHUNK` at a time, with the given reader. */
async function textsFor(ids: string[], read: (chunk: string[]) => Promise<{ id: string; details: string }[]>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const list = ids.slice(0, TEXT_MAX);
  for (let i = 0; i < list.length; i += TEXT_CHUNK) {
    for (const r of await read(list.slice(i, i + TEXT_CHUNK))) out.set(r.id, r.details);
  }
  return out;
}

/** How long a delivery made while the candidate views the list stays fresh (same profile). */
const VIEW_FRESH_MS = 60 * 60 * 1000;

export type LastDelivery = { profile_version: string | null; delivered_at: string } | null;

/** The candidate's last delivery of jobs for you, if any. */
export async function lastDelivery(ctx: Ctx): Promise<LastDelivery> {
  const res = await ctx.supabase.from("catalog_deliveries").select("profile_version, delivered_at").eq("user_id", ctx.userId).maybeSingle();
  if (res.error) throw new Error("load delivery: " + res.error.message);
  return res.data;
}

/**
 * Whether jobs for you need delivering for this approved profile: "first" when none were
 * delivered for it yet (just approved, or never), so the list would be empty or out of date
 * without it; "stale" when the last delivery is over an hour old; else "fresh".
 */
export function deliveryDue(last: LastDelivery, profileVersion: string, now = Date.now()): "first" | "stale" | "fresh" {
  if (!last || last.profile_version !== profileVersion) return "first";
  return now - Date.parse(last.delivered_at) < VIEW_FRESH_MS ? "fresh" : "stale";
}

/**
 * Bring the signed-in candidate's jobs for you up to date, when their last delivery is over an
 * hour old or used an older profile, or always with `force` (just after the list was read). Returns how many jobs were added (0 when it was fresh, or
 * there is no approved profile).
 */
export async function deliverForMe(ctx: Ctx, o: { force?: boolean } = {}): Promise<number> {
  const [last, latest] = await Promise.all([
    lastDelivery(ctx),
    ctx.supabase.from("profile_versions").select("id").eq("user_id", ctx.userId).eq("status", "approved")
      .order("version", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (latest.error) throw new Error("load profile: " + latest.error.message);
  if (!latest.data) return 0;
  if (!o.force && deliveryDue(last, latest.data.id) === "fresh") return 0;
  const inputs = await ctx.supabase.rpc("catalog_inputs");
  if (inputs.error) throw new Error("catalog inputs: " + inputs.error.message);
  if (!inputs.data) return 0;
  const d = inputs.data as CatalogInputs;
  const texts = await textsFor(shortlist(d), async (ids) => {
    const res = await ctx.supabase.from("catalog_jobs").select("id, details").in("id", ids);
    if (res.error) throw new Error("load job text: " + res.error.message);
    return res.data ?? [];
  });
  const items = pickForCandidate(d, texts);
  const rec = await ctx.supabase.rpc("deliver_catalog_jobs", { p_profile_version: (inputs.data as CatalogInputs).profile_version, p_items: items });
  if (rec.error) throw new Error("deliver: " + rec.error.message);
  return rec.data as number;
}

/** Most of a posting's text kept for the fit and skills checks. */
export const DETAILS_MAX = 6000;

/**
 * The text kept for each posting, with its line breaks (they mark the bullets the fit check reads
 * requirements from). Postings that came with no text are left out, so a board that lists jobs
 * without descriptions (SmartRecruiters) never blanks a description read from the posting itself.
 */
export const detailRows = (postings: Posting[]) =>
  postings.map((p) => ({ external_id: p.external_id, details: fitText(p.description).slice(0, DETAILS_MAX) })).filter((r) => r.details.length > 0);

/** A company not read for this long (the daily run failed, or never ran), or never read, is read when a candidate opens Jobs. */
const STALE_MS = 26 * 60 * 60 * 1000;

/**
 * Make sure there are jobs to match: when any company on the list has never been read, or not in
 * the last 26 hours, read the companies due now (up to `budgetMs`), as the daily run would. What
 * does not fit is read on the next visit. Uses the same cron secret as the daily run, on the
 * server only. Returns whether a read ran.
 */
export async function fillCatalogIfStale(ctx: Ctx, anon: SupabaseClient, secret: string | undefined, budgetMs = 15_000, fetcher?: Fetcher): Promise<boolean> {
  if (!secret) return false;
  const oldest = await ctx.supabase.from("catalog_companies").select("last_checked_at").eq("active", true)
    .order("last_checked_at", { ascending: true, nullsFirst: true }).limit(1).maybeSingle();
  if (oldest.error) throw new Error("load catalog: " + oldest.error.message);
  if (!oldest.data) return false;
  const at = oldest.data.last_checked_at as string | null;
  if (at && Date.now() - Date.parse(at) < STALE_MS) return false;
  await runCatalog({ anon, secret, fetcher, readBudgetMs: budgetMs, deliverBudgetMs: 0 });
  return true;
}

export type CatalogRunResult = {
  companies: number; companies_failed: number; jobs_added: number;
  /** Candidates tried. Skipped: their account or approved profile went away meanwhile. Failed: logged, tried again the next day. */
  candidates: number; candidates_skipped: number; candidates_failed: number;
  delivered: number;
};

type Claimed = { company_id: string; provider: FeedProvider; board: string; company: string };
type Run = { anon: SupabaseClient; secret: string; fetcher?: Fetcher; now?: () => number };

/** Candidates asked for at a time, and the most cron_catalog_due gives in one call. */
const DUE_BATCH = 10;
const DUE_MAX = 200;

/**
 * The scheduled part: read the companies due (not read for 20 hours), a few at a time, until
 * `readBudgetMs` has passed; then deliver to candidates due until `deliverBudgetMs` more has
 * passed. What is left over is first in line the next day. One candidate's failure does not stop the
 * others, and each is tried at most once a run. Public key and cron secret only.
 */
export async function runCatalog(o: Run & { readBudgetMs?: number; deliverBudgetMs?: number; batch?: number }): Promise<CatalogRunResult> {
  const now = o.now ?? Date.now;
  const out: CatalogRunResult = { companies: 0, companies_failed: 0, jobs_added: 0, candidates: 0, candidates_skipped: 0, candidates_failed: 0, delivered: 0 };
  const readUntil = now() + (o.readBudgetMs ?? 20_000);
  while (now() < readUntil) {
    const claim = await o.anon.rpc("cron_claim_catalog", { p_secret: o.secret, p_limit: o.batch ?? 12 });
    if (claim.error) throw new Error("claim catalog: " + claim.error.message);
    const companies = (claim.data ?? []) as Claimed[];
    if (companies.length === 0) break;
    await Promise.all(companies.map((c) => readOne(o, c, out)));
  }
  const deliverUntil = now() + (o.deliverBudgetMs ?? 10_000);
  // Tried in this run without a delivery being recorded: they stay due, at the front of the list,
  // so ask for that many more and pass over them.
  const undelivered = new Set<string>();
  while (now() < deliverUntil) {
    const due = await o.anon.rpc("cron_catalog_due", { p_secret: o.secret, p_limit: Math.min(DUE_BATCH + undelivered.size, DUE_MAX) });
    if (due.error) throw new Error("catalog due: " + due.error.message);
    const users = ((due.data ?? []) as { user_id: string }[]).map((u) => u.user_id).filter((u) => !undelivered.has(u));
    if (users.length === 0) break;
    for (const user of users) {
      if (now() >= deliverUntil) break;
      out.candidates++;
      try {
        const added = await deliverOne(o, user);
        if (added === null) { out.candidates_skipped++; undelivered.add(user); }
        else out.delivered += added;
      } catch (e) {
        out.candidates_failed++;
        undelivered.add(user);
        console.error("[catalog delivery failed]", failureLabel(e));
      }
    }
  }
  return out;
}

/**
 * Read one company now (/admin → Sources → Sync now), after admin_start_catalog_check opened the
 * check. Same steps as the morning run; candidates get any new matches at the next run.
 */
export async function readCatalogCompany(o: Run, c: Claimed): Promise<{ failed: boolean; added: number }> {
  const out: CatalogRunResult = { companies: 0, companies_failed: 0, jobs_added: 0, candidates: 0, candidates_skipped: 0, candidates_failed: 0, delivered: 0 };
  await readOne(o, c, out);
  return { failed: out.companies_failed > 0, added: out.jobs_added };
}

async function readOne(o: Run, c: Claimed, out: CatalogRunResult) {
  out.companies++;
  try {
    // Our own name for the company: boards sometimes send names like "Acme Job Board".
    const postings = (await fetchBoard(c.provider, c.board, c.company, o.fetcher)).map((p) => ({ ...p, company: c.company }));
    const rec = await o.anon.rpc("cron_record_catalog_fetch", { p_secret: o.secret, p_company: c.company_id, p_postings: postingRows(postings) });
    if (rec.error) throw new Error("record catalog: " + rec.error.message);
    out.jobs_added += (rec.data as { added: number }).added;
    // The text, for the skills check: sent apart, 100 postings at a time, and kept only when changed.
    const texts = detailRows(postings);
    for (let i = 0; i < texts.length; i += TEXT_CHUNK) {
      const det = await o.anon.rpc("cron_record_catalog_details", { p_secret: o.secret, p_company: c.company_id, p_items: texts.slice(i, i + TEXT_CHUNK) });
      if (det.error) throw new Error("record job text: " + det.error.message);
    }
  } catch (e) {
    out.companies_failed++;
    const err = e instanceof BoardError ? e : new BoardError("failed", "Could not read the board.");
    const rec = await o.anon.rpc("cron_record_catalog_failure", { p_secret: o.secret, p_company: c.company_id, p_status: err.status, p_error: err.message });
    if (rec.error && !/no check in progress/.test(rec.error.message)) throw new Error("record catalog failure: " + rec.error.message);
  }
}

/** Postings without text read from their own page in one daily run, and how many at once. */
export const BACKFILL_MAX = 150;
const BACKFILL_PARALLEL = 5;

export type BackfillResult = { tried: number; filled: number; failed: number };

/**
 * Boards that list postings without their text (SmartRecruiters): read the text from each posting
 * through the board's official Posting API, newest postings first, at most `limit` a run and
 * until `budgetMs` has passed. A posting that could not be read is tried again after 7 days; one
 * handed out but not reached before the time ran out waits as long. Public key and cron secret only.
 */
export async function backfillDetails(o: Run & { budgetMs?: number; limit?: number }): Promise<BackfillResult> {
  const now = o.now ?? Date.now;
  const until = now() + (o.budgetMs ?? 20_000);
  const out: BackfillResult = { tried: 0, filled: 0, failed: 0 };
  const res = await o.anon.rpc("cron_catalog_missing_details", { p_secret: o.secret, p_limit: o.limit ?? BACKFILL_MAX });
  if (res.error) throw new Error("missing job text: " + res.error.message);
  const queue = [...((res.data ?? []) as { company_id: string; provider: FeedProvider; board: string; company: string; external_id: string }[])];
  const found = new Map<string, { external_id: string; details: string }[]>();
  const worker = async () => {
    for (let item = queue.shift(); item && now() < until; item = queue.shift()) {
      out.tried++;
      const text = await fetchDescription(item.provider, item.board, item.company, item.external_id, o.fetcher).catch(() => null);
      const details = fitText(text).slice(0, DETAILS_MAX);
      if (!details) { out.failed++; continue; }
      found.set(item.company_id, [...(found.get(item.company_id) ?? []), { external_id: item.external_id, details }]);
    }
  };
  await Promise.all(Array.from({ length: BACKFILL_PARALLEL }, worker));
  for (const [company, items] of found) {
    for (let i = 0; i < items.length; i += TEXT_CHUNK) {
      const det = await o.anon.rpc("cron_record_catalog_details", { p_secret: o.secret, p_company: company, p_items: items.slice(i, i + TEXT_CHUNK) });
      if (det.error) throw new Error("record job text: " + det.error.message);
      out.filled += det.data as number;
    }
  }
  return out;
}

/** A database call that failed while delivering to one candidate. */
class DeliveryError extends Error {
  constructor(step: string, error: { code?: string; message: string }) {
    // P0001 is our own "raise exception", always fixed text. Other messages can quote a row's values.
    super(`${step}: ${error.code === "P0001" ? error.message : error.code || "no code"}`);
  }
}

/** What went wrong, without personal data: other errors (a profile that does not parse) can quote it, so only their name is given. */
const failureLabel = (e: unknown) => (e instanceof DeliveryError ? e.message : e instanceof Error ? e.name : "unknown");

/**
 * Deliver to one candidate. Returns how many jobs were added, or null when there is no longer
 * anyone to deliver to: the account was deleted (or is being deleted), or the profile is gone.
 */
async function deliverOne(o: Run, user: string): Promise<number | null> {
  const inputs = await o.anon.rpc("cron_catalog_inputs", { p_secret: o.secret, p_user: user });
  if (inputs.error) throw new DeliveryError("catalog inputs", inputs.error);
  if (!inputs.data) return null;
  const d = inputs.data as CatalogInputs;
  const texts = await textsFor(shortlist(d), async (ids) => {
    const res = await o.anon.rpc("cron_catalog_details", { p_secret: o.secret, p_ids: ids });
    if (res.error) throw new DeliveryError("load job text", res.error);
    return (res.data ?? []) as { id: string; details: string }[];
  });
  const rec = await o.anon.rpc("cron_deliver_catalog_jobs", { p_secret: o.secret, p_user: user, p_profile_version: d.profile_version, p_items: pickForCandidate(d, texts) });
  if (rec.error && /profile not found|account is being deleted/.test(rec.error.message)) return null;
  if (rec.error) throw new DeliveryError("deliver", rec.error);
  return rec.data as number;
}
