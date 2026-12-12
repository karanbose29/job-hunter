import type { SupabaseClient } from "@supabase/supabase-js";
import { matchPosting, rolePhrases, type Match, type PostingFacts } from "@/lib/fit/match";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { BoardError, fetchBoard, type FeedProvider, type Fetcher } from "@/lib/sources/boards";
import { postingRows } from "./sources";
import type { Ctx } from "./types";

/**
 * Jobs for you. Job Hunter keeps a list of hiring companies (catalog_companies) and reads their
 * public job boards once a day. Postings whose title contains a role the candidate wants (seniority
 * aside), and that nothing in their preferences rules out, are copied into the candidate's own list of found jobs,
 * so they need not follow any board. Matching is the same explained, rule-based check as for
 * followed boards (src/lib/fit/match.ts).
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
 * Which catalog postings to give a candidate: the title must contain a role they want, as a phrase
 * (a related title, such as Product Analyst or Product Marketing Manager for Product Manager, is
 * not enough for a feed that arrives on its own), the place must clearly suit them (their own
 * place, or remote open to India), and nothing may rule the posting out. Full matches first, then newest (inputs come newest first).
 */
const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim().split(" ").filter(Boolean);

/**
 * Whether the title contains one of the wanted roles as a phrase, in order: "Senior Product
 * Manager II" contains "Product Manager"; "Product Marketing Manager" does not.
 */
export function titleHasRole(title: string, desiredRoles: string): boolean {
  const t = words(title);
  return rolePhrases(desiredRoles).some((phrase) => {
    const p = words(phrase);
    return p.length > 0 && t.some((_, i) => p.every((w, j) => t[i + j] === w));
  });
}

/** A remote posting open to India: it says India, or names no place, or a region that can include it. */
const OPEN_REMOTE = /^[\s\W]*(remote|anywhere|worldwide|global|apac|asia|asia pacific)([\s\W]+(remote|anywhere|worldwide|global|apac|asia|asia pacific|hybrid|first|friendly))*[\s\W]*$/i;

/** For the feed, the place must clearly suit the candidate: their own place, or remote open to India. */
function placeSuits(location: string | null, match: Match): boolean {
  const where = match.criteria.find((c) => c.topic === "Location");
  if (where?.result === "meets") return true;
  return where?.result === "unknown" && OPEN_REMOTE.test(location ?? "");
}

export function pickForCandidate(inputs: CatalogInputs): { id: string; level: Match["level"]; match: Match }[] {
  const profile = profileDataSchema.parse(inputs.data);
  const prefs = preferencesSchema.parse(inputs.preferences ?? {});
  const picked = inputs.postings
    .filter((p) => titleHasRole(p.title, prefs.desired_roles))
    .map((p) => ({ id: p.id, location: p.location, match: matchPosting(p, profile, prefs) }))
    .filter(({ match, location }) => match.level !== "misses" && match.criteria[0].result === "meets" && placeSuits(location, match))
    .map(({ id, match }) => ({ id, level: match.level, match }));
  const rank = (l: Match["level"]) => (l === "meets" ? 0 : 1);
  return picked.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p.level) - rank(b.p.level) || a.i - b.i).map(({ p }) => p).slice(0, DELIVER_MAX);
}

/** Whether the candidate has said which roles they want; without that nothing can be delivered. */
export function hasDesiredRoles(preferences: unknown): boolean {
  return preferencesSchema.parse(preferences ?? {}).desired_roles.trim().length > 0;
}

/** How long a delivery made while the candidate views the list stays fresh (same profile). */
const VIEW_FRESH_MS = 60 * 60 * 1000;

/**
 * Bring the signed-in candidate's jobs for you up to date, when their last delivery is over an
 * hour old or used an older profile. Returns how many jobs were added (0 when it was fresh, or
 * there is no approved profile).
 */
export async function deliverForMe(ctx: Ctx): Promise<number> {
  const last = await ctx.supabase.from("catalog_deliveries").select("profile_version, delivered_at").eq("user_id", ctx.userId).maybeSingle();
  if (last.error) throw new Error("load delivery: " + last.error.message);
  const latest = await ctx.supabase.from("profile_versions").select("id").eq("user_id", ctx.userId).eq("status", "approved")
    .order("version", { ascending: false }).limit(1).maybeSingle();
  if (latest.error) throw new Error("load profile: " + latest.error.message);
  if (!latest.data) return 0;
  if (last.data && last.data.profile_version === latest.data.id && Date.now() - Date.parse(last.data.delivered_at) < VIEW_FRESH_MS) return 0;
  const inputs = await ctx.supabase.rpc("catalog_inputs");
  if (inputs.error) throw new Error("catalog inputs: " + inputs.error.message);
  if (!inputs.data) return 0;
  const items = pickForCandidate(inputs.data as CatalogInputs);
  const rec = await ctx.supabase.rpc("deliver_catalog_jobs", { p_profile_version: (inputs.data as CatalogInputs).profile_version, p_items: items });
  if (rec.error) throw new Error("deliver: " + rec.error.message);
  return rec.data as number;
}

export type CatalogRunResult = { companies: number; companies_failed: number; jobs_added: number; candidates: number; delivered: number };

type Claimed = { company_id: string; provider: FeedProvider; board: string; company: string };
type Run = { anon: SupabaseClient; secret: string; fetcher?: Fetcher; now?: () => number };

/**
 * The scheduled part: read the companies due (not read for 20 hours), a few at a time, until
 * `readBudgetMs` has passed; then deliver to candidates due until `deliverBudgetMs` more has
 * passed. What is left over is first in line the next day. Public key and cron secret only.
 */
export async function runCatalog(o: Run & { readBudgetMs?: number; deliverBudgetMs?: number; batch?: number }): Promise<CatalogRunResult> {
  const now = o.now ?? Date.now;
  const out: CatalogRunResult = { companies: 0, companies_failed: 0, jobs_added: 0, candidates: 0, delivered: 0 };
  const readUntil = now() + (o.readBudgetMs ?? 20_000);
  while (now() < readUntil) {
    const claim = await o.anon.rpc("cron_claim_catalog", { p_secret: o.secret, p_limit: o.batch ?? 12 });
    if (claim.error) throw new Error("claim catalog: " + claim.error.message);
    const companies = (claim.data ?? []) as Claimed[];
    if (companies.length === 0) break;
    await Promise.all(companies.map((c) => readOne(o, c, out)));
  }
  const deliverUntil = now() + (o.deliverBudgetMs ?? 10_000);
  while (now() < deliverUntil) {
    const due = await o.anon.rpc("cron_catalog_due", { p_secret: o.secret, p_limit: 10 });
    if (due.error) throw new Error("catalog due: " + due.error.message);
    const users = ((due.data ?? []) as { user_id: string }[]).map((u) => u.user_id);
    if (users.length === 0) break;
    for (const user of users) {
      if (now() >= deliverUntil) break;
      out.candidates++;
      out.delivered += await deliverOne(o, user);
    }
  }
  return out;
}

async function readOne(o: Run, c: Claimed, out: CatalogRunResult) {
  out.companies++;
  try {
    // Our own name for the company: boards sometimes send names like "Acme Job Board".
    const postings = (await fetchBoard(c.provider, c.board, c.company, o.fetcher, { light: true })).map((p) => ({ ...p, company: c.company }));
    const rec = await o.anon.rpc("cron_record_catalog_fetch", { p_secret: o.secret, p_company: c.company_id, p_postings: postingRows(postings) });
    if (rec.error) throw new Error("record catalog: " + rec.error.message);
    out.jobs_added += (rec.data as { added: number }).added;
  } catch (e) {
    out.companies_failed++;
    const err = e instanceof BoardError ? e : new BoardError("failed", "Could not read the board.");
    const rec = await o.anon.rpc("cron_record_catalog_failure", { p_secret: o.secret, p_company: c.company_id, p_status: err.status, p_error: err.message });
    if (rec.error && !/no check in progress/.test(rec.error.message)) throw new Error("record catalog failure: " + rec.error.message);
  }
}

async function deliverOne(o: Run, user: string): Promise<number> {
  const inputs = await o.anon.rpc("cron_catalog_inputs", { p_secret: o.secret, p_user: user });
  if (inputs.error) throw new Error("catalog inputs: " + inputs.error.message);
  if (!inputs.data) return 0;
  const d = inputs.data as CatalogInputs;
  const rec = await o.anon.rpc("cron_deliver_catalog_jobs", { p_secret: o.secret, p_user: user, p_profile_version: d.profile_version, p_items: pickForCandidate(d) });
  if (rec.error) throw new Error("deliver: " + rec.error.message);
  return rec.data as number;
}
