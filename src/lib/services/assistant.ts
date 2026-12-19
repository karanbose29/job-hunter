import { ACTION_KEY, mergeSteps, SNOOZE_DAYS, WATCH_NEW_DAYS, suggestions, type ActionType, type AssistantApp, type Remembered, type Suggestion, type WatchRole } from "@/lib/assistant";
import { todayInIndia } from "@/lib/dates";
import { matchBucket } from "@/lib/fit/bucket";
import type { Match } from "@/lib/fit/match";
import { nextSteps } from "@/lib/next-steps";
import { openTasks } from "./crm";
import { companyKey } from "@/lib/referrals";
import { listColumns, type Board, type BoardCard } from "./applications";
import { referralFacts } from "./referral-asks";
import { isUuid, maybe, must, UserError, type Ctx } from "./types";

/** At most this many companies on a watchlist (the database holds the same limit). */
export const WATCHLIST_MAX = 50;
/** Choices older than this are forgotten: the moments they were about have long passed. */
const FORGET_DAYS = 180;

const failed = (what: string, e: { message: string }) => new Error(`${what}: ${e.message}`);

/** Facts the rules need about the board's Ready, Follow up and Interviewing cards, in a few reads. */
async function appFacts(ctx: Ctx, cards: BoardCard[]): Promise<AssistantApp[]> {
  if (cards.length === 0) return [];
  const ids = cards.map((c) => c.id);
  const [events, people] = await Promise.all([
    ctx.supabase.from("application_events").select("application_id, created_at").eq("user_id", ctx.userId).eq("kind", "followed_up").in("application_id", ids).limit(2000),
    ctx.supabase.from("application_contacts").select("application_id").eq("user_id", ctx.userId).in("application_id", ids).limit(2000),
  ]);
  if (events.error) throw failed("load follow-ups", events.error);
  if (people.error) throw failed("load people", people.error);
  const count = (rows: { application_id: string }[], keep: (r: { application_id: string; created_at?: string }) => boolean = () => true) => {
    const m = new Map<string, number>();
    for (const r of rows) if (keep(r)) m.set(r.application_id, (m.get(r.application_id) ?? 0) + 1);
    return m;
  };
  const since = new Map(cards.map((c) => [c.id, c.stage_changed_at]));
  // Only follow-ups since the card last reached its stage: moving back to Applied starts afresh.
  const followUps = count(events.data ?? [], (r) => r.created_at! >= since.get(r.application_id)!);
  const contacts = count(people.data ?? []);
  const docs = (c: BoardCard, status: string) => (c.job.document_versions ?? []).filter((d) => d.status === status).length;
  return cards.map((c) => ({
    id: c.id, stage: c.stage, follow_up_from: c.follow_up_from, follow_up_due_on: c.follow_up_due_on, stage_changed_at: c.stage_changed_at, next_action_due: c.next_action_due,
    interview_at: c.interview_at ?? null, awaiting_confirmation: c.awaiting_confirmation,
    job: { id: c.job.id, title: c.job.title, company: c.job.company },
    followUps: followUps.get(c.id) ?? 0, contacts: contacts.get(c.id) ?? 0, drafts: docs(c, "draft"), approved: docs(c, "approved"),
  }));
}

/** New postings at watched companies that fit the approved profile, from the last week. */
async function watchedRoles(ctx: Ctx, profileVersionId: string | null, keys: Set<string>, now: Date): Promise<WatchRole[]> {
  if (!profileVersionId || keys.size === 0) return [];
  const res = await ctx.supabase.from("found_jobs").select("id, title, company, match, first_seen_at")
    .eq("user_id", ctx.userId).is("dismissed_at", null).is("gone_at", null).is("saved_job_id", null)
    .eq("match_profile_version", profileVersionId).in("match_level", ["meets", "partly"])
    .gte("first_seen_at", new Date(now.getTime() - WATCH_NEW_DAYS * 864e5).toISOString())
    .order("first_seen_at", { ascending: false }).limit(300);
  if (res.error) throw failed("load watched roles", res.error);
  return (res.data ?? []).filter((r) => keys.has(companyKey(r.company)))
    .map((r) => ({ foundId: r.id, title: r.title, company: r.company, match: r.match as Match | null, first_seen_at: r.first_seen_at }));
}

/** What the candidate chose about suggestions, except snoozes that have run out. */
async function remembered(ctx: Ctx, now: Date): Promise<Remembered[]> {
  const res = await ctx.supabase.from("assistant_actions").select("action_key, status, snooze_until")
    .eq("user_id", ctx.userId).or(`status.neq.snoozed,snooze_until.gt.${now.toISOString()}`).limit(5000);
  if (res.error) throw failed("load choices", res.error);
  return (res.data ?? []) as Remembered[];
}

/**
 * The dashboard's suggestions for this board. If they cannot be worked out, the dashboard still
 * shows (with nextSteps only): they are a convenience.
 */
export async function loadSuggestions(ctx: Ctx, board: Board, profileVersionId: string | null, now = new Date()): Promise<Suggestion[]> {
  const cards = board.columns.filter((c) => ["preparing", "followup", "interviewing"].includes(c.column)).flatMap((c) => c.cards);
  const active = board.columns.filter((c) => ["saved", "preparing", "applied", "followup", "interviewing"].includes(c.column)).flatMap((c) => c.cards);
  const watch = await listWatchlist(ctx);
  const [apps, roles, memory, people] = await Promise.all([
    appFacts(ctx, cards), watchedRoles(ctx, profileVersionId, new Set(watch.map((w) => w.company_normalized)), now), remembered(ctx, now),
    // Referral rows are a convenience on top: without them the rest still shows.
    referralFacts(ctx, active, now).catch((e) => { console.error("[referral rows]", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return { asks: [], checks: [] }; }),
  ]);
  return suggestions(apps, roles, memory, now, todayInIndia(now), people);
}

export type Choice = { key: string; status: "snoozed" | "dismissed" | "completed"; days?: number; reason?: string };

/** Snooze, dismiss or mark done one suggestion. Choosing again replaces the earlier choice. */
export async function rememberChoice(ctx: Ctx, c: Choice, now = new Date()) {
  const m = ACTION_KEY.exec(c.key);
  if (!m) throw new UserError("That suggestion no longer exists.");
  const type = m[1] as ActionType;
  const id = m[2];
  if (c.status === "snoozed" && !(SNOOZE_DAYS as readonly number[]).includes(c.days ?? 0)) throw new UserError("Choose how long to snooze it for.");
  const reason = c.status === "dismissed" ? (c.reason ?? "").trim().slice(0, 200) || null : null;
  const row = {
    user_id: ctx.userId, action_key: c.key, action_type: type, status: c.status, dismiss_reason: reason,
    application_id: type === "watchlist_role" ? null : id, found_job_id: type === "watchlist_role" ? id : null,
    snooze_until: c.status === "snoozed" ? new Date(now.getTime() + c.days! * 864e5).toISOString() : null,
  };
  const res = await ctx.supabase.from("assistant_actions").upsert(row, { onConflict: "user_id,action_key" });
  if (res.error) {
    if (/not found/.test(res.error.message)) throw new UserError("That suggestion no longer exists.");
    throw failed("save choice", res.error);
  }
  // Keep the list short: old choices are about moments long gone.
  const old = await ctx.supabase.from("assistant_actions").delete().eq("user_id", ctx.userId).lt("updated_at", new Date(now.getTime() - FORGET_DAYS * 864e5).toISOString());
  if (old.error) console.error("[assistant] tidy", old.error.code ?? "error");
}

export type Watched = { id: string; company_name: string; company_normalized: string; created_at: string };

export async function listWatchlist(ctx: Ctx): Promise<Watched[]> {
  return must(await ctx.supabase.from("company_watchlist").select("id, company_name, company_normalized, created_at")
    .eq("user_id", ctx.userId).order("company_name").limit(WATCHLIST_MAX), "load watchlist") as Watched[];
}

/** Whether a company is on the watchlist (any spelling of it), and its row if so. */
export async function watchedCompany(ctx: Ctx, company: string): Promise<Watched | null> {
  const key = companyKey(company);
  if (!key) return null;
  return maybe(await ctx.supabase.from("company_watchlist").select("id, company_name, company_normalized, created_at")
    .eq("user_id", ctx.userId).eq("company_normalized", key).maybeSingle(), "load watched company") as Watched | null;
}

export async function addToWatchlist(ctx: Ctx, company: string): Promise<Watched> {
  const name = company.replace(/\s+/g, " ").trim();
  if (!name) throw new UserError("Add the company name.");
  if (name.length > 200) throw new UserError("Keep the company name to 200 characters.");
  if (!companyKey(name)) throw new UserError("That does not look like a company name.");
  const existing = await watchedCompany(ctx, name);
  if (existing) return existing;
  const res = await ctx.supabase.from("company_watchlist").insert({ user_id: ctx.userId, company_name: name })
    .select("id, company_name, company_normalized, created_at").single();
  if (res.error) {
    if (/limit reached/.test(res.error.message)) throw new UserError(`Your watchlist holds up to ${WATCHLIST_MAX} companies. Remove one first.`);
    // Added at the same moment elsewhere: it is on the list either way.
    if (res.error.code === "23505") return (await watchedCompany(ctx, name))!;
    throw failed("add to watchlist", res.error);
  }
  return res.data as Watched;
}

export async function removeFromWatchlist(ctx: Ctx, id: string) {
  if (!isUuid(id)) throw new UserError("That company is not on your watchlist.");
  const res = await ctx.supabase.from("company_watchlist").delete().eq("id", id).eq("user_id", ctx.userId);
  if (res.error) throw failed("remove from watchlist", res.error);
}

/** Take back a snooze, dismissal or "done": the suggestion shows again. */
export async function undoChoice(ctx: Ctx, key: string) {
  if (!ACTION_KEY.test(key)) throw new UserError("That suggestion no longer exists.");
  const res = await ctx.supabase.from("assistant_actions").delete().eq("user_id", ctx.userId).eq("action_key", key);
  if (res.error) throw failed("undo choice", res.error);
}

/** Postings from the last week that match every preference that could be checked (the "priority" bucket). */
export async function newPriorityRoles(ctx: Ctx, profileVersionId: string | null, now = new Date()): Promise<number> {
  if (!profileVersionId) return 0;
  const res = await ctx.supabase.from("found_jobs").select("match")
    .eq("user_id", ctx.userId).is("dismissed_at", null).is("gone_at", null).is("saved_job_id", null)
    .eq("match_profile_version", profileVersionId).eq("match_level", "meets")
    .gte("first_seen_at", new Date(now.getTime() - WATCH_NEW_DAYS * 864e5).toISOString()).limit(500);
  if (res.error) throw failed("count new roles", res.error);
  return (res.data ?? []).filter((r) => r.match && matchBucket(r.match as Match) === "priority").length;
}

/** Whether any posting fits the current profile and is still open on Hunt: one row read, no more. */
export async function hasOpenMatches(ctx: Ctx, profileVersionId: string | null): Promise<boolean> {
  if (!profileVersionId) return false;
  const res = await ctx.supabase.from("found_jobs").select("id")
    .eq("user_id", ctx.userId).is("dismissed_at", null).is("gone_at", null).is("saved_job_id", null)
    .eq("match_profile_version", profileVersionId).in("match_level", ["meets", "partly"]).limit(1);
  if (res.error) throw failed("check matches", res.error);
  return (res.data ?? []).length > 0;
}

/** Interviewing cards whose next interview is in the coming week. */
export function interviewsThisWeek(board: Board, now = new Date()): number {
  const end = now.getTime() + 7 * 864e5;
  const cards = board.columns.find((c) => c.column === "interviewing")?.cards ?? [];
  return cards.filter((c) => c.interview_at && new Date(c.interview_at).getTime() >= now.getTime() && new Date(c.interview_at).getTime() <= end).length;
}

/**
 * Everything the dashboard lists under Today, read with only the columns it needs: for Hunt's pill.
 * Never throws: the pill is a convenience, so Hunt shows without it.
 */
export async function briefingSteps(ctx: Ctx, profileVersionId: string | null, now = new Date()) {
  try {
    const [board, tasks] = await Promise.all([listColumns(ctx, ["preparing", "followup", "interviewing"], now), openTasks(ctx)]);
    return mergeSteps(nextSteps(board.columns, tasks, todayInIndia(now)), await loadSuggestions(ctx, board, profileVersionId, now));
  } catch (e) {
    console.error("[briefing]", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return [];
  }
}
