import { z } from "zod";
import { trackEvent } from "@/lib/analytics-server";
import { todayInIndia } from "@/lib/dates";
import { safeEmployerUrl } from "@/lib/url";
import { keysetPage, type Page } from "./paging";
import { externalJobSignal, recordLearning } from "./learning";
import { must, OUTCOMES, STAGES, UserError, type Ctx, type Outcome, type Stage } from "./types";

export type Job = {
  id: string; title: string; company: string; location: string | null; source_url: string | null;
  compensation: string | null; description: string; created_at: string;
};
export type Application = {
  id: string; job_id: string; stage: Stage; closed_reason: string | null; next_action: string | null;
  next_action_due: string | null; employer_url: string | null; awaiting_confirmation: boolean;
  external_opened_at: string | null; applied_at: string | null; applied_provenance: string | null;
  confirm_snoozed_until: string | null; created_at: string; updated_at: string;
  close_outcome: Outcome | null; interview_round: string | null; followed_up_at: string | null;
  stage_changed_at: string; follow_up_from: string;
  /** The date the candidate chose to follow up, if any; and the day the card shows in Follow up (migration 20270102100000). */
  follow_up_chosen_on: string | null; follow_up_due_on: string;
  /** When the next interview is, as the candidate entered it (migration 20261231160000). */
  interview_at?: string | null;
};
export type BoardCard = Application & {
  job: Pick<Job, "id" | "title" | "company" | "location"> & {
    assessments?: { result: { strengths: unknown[]; requirements_found: number }; created_at: string }[];
    document_versions?: { status: string }[];
  };
};

const jobInput = z.object({
  title: z.string().trim().min(1, "Add the job title.").max(300),
  company: z.string().trim().min(1, "Add the company name.").max(300),
  location: z.string().trim().max(200).optional().default(""),
  source_url: z.string().trim().max(2000).optional().default(""),
  compensation: z.string().trim().max(200).optional().default(""),
  description: z.string().trim().max(30000).optional().default(""),
});

/**
 * Add a job the candidate pasted, with its Saved card and first timeline entry, in one
 * database transaction. A retried submission with the same request id returns the job
 * created the first time instead of adding a duplicate.
 */
export async function addJob(ctx: Ctx, input: z.input<typeof jobInput>, requestId?: string) {
  const parsed = jobInput.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const v = parsed.data;
  let sourceUrl: string | null = null;
  if (v.source_url) {
    const check = safeEmployerUrl(v.source_url);
    if (!check.ok) throw new UserError(check.error);
    sourceUrl = check.url;
  }
  const rid = requestId && /^[0-9a-f-]{36}$/i.test(requestId) ? requestId : null;
  const res = await ctx.supabase.rpc("add_job", {
    p_title: v.title, p_company: v.company, p_location: v.location || null, p_source_url: sourceUrl,
    p_compensation: v.compensation || null, p_description: v.description, p_request_id: rid,
  });
  if (res.error) throw new Error("add job: " + res.error.message);
  const out = res.data as { job: Job; application: Application; created: boolean };
  // An employer from outside the catalog, so ones many candidates save can be added to it.
  if (out.created) {
    const signal = externalJobSignal(v.company, sourceUrl);
    if (signal) await recordLearning(ctx, null, [signal]);
  }
  return { job: out.job, application: out.application, created: out.created };
}

/**
 * Change a saved job's details. The employer link on the card follows the job link,
 * and the timeline records which fields changed (names only, not the text).
 */
export async function updateJob(ctx: Ctx, jobId: string, input: z.input<typeof jobInput>) {
  const parsed = jobInput.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const v = parsed.data;
  let sourceUrl: string | null = null;
  if (v.source_url) {
    const check = safeEmployerUrl(v.source_url);
    if (!check.ok) throw new UserError(check.error);
    sourceUrl = check.url;
  }
  if (!(await getJobWithApplication(ctx, jobId))) throw new UserError("That job was not found.");
  // One transaction: the job, the fit check it invalidates, the card's link and the history entry.
  // Saving the same values again (a retry or double submit) changes and logs nothing.
  const res = await ctx.supabase.rpc("update_job", {
    p_job_id: jobId, p_title: v.title, p_company: v.company, p_location: v.location || null,
    p_source_url: sourceUrl, p_compensation: v.compensation || null, p_description: v.description,
  });
  if (res.error) throw new Error("update job: " + res.error.message);
  const changed = (res.data ?? []) as string[];
  const after = await getJobWithApplication(ctx, jobId);
  if (!after) throw new UserError("That job was not found.");
  return { job: after.job, changed };
}

/**
 * Delete a saved job. The database removes its card, timeline, notes, fit checks
 * and documents with it (foreign keys cascade). Row-level security limits this
 * to the signed-in user's own job.
 */
export async function deleteJob(ctx: Ctx, jobId: string) {
  const res = await ctx.supabase.from("jobs").delete().eq("id", jobId).eq("user_id", ctx.userId).select("id");
  if (res.error) throw new Error("delete job: " + res.error.message);
  if (!res.data || res.data.length === 0) throw new UserError("That job was not found.");
}

/** The job and its card, or null if this user has no such job. Read failures are errors, not "not found". */
export async function getJobWithApplication(ctx: Ctx, jobId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return null;
  const j = await ctx.supabase.from("jobs").select("*").eq("id", jobId).eq("user_id", ctx.userId).maybeSingle();
  if (j.error) throw new Error("load job: " + j.error.message);
  const job = j.data as Job | null;
  if (!job) return null;
  const a = await ctx.supabase.from("applications").select("*").eq("job_id", jobId).eq("user_id", ctx.userId).maybeSingle();
  if (a.error) throw new Error("load card: " + a.error.message);
  return { job, application: a.data as Application | null };
}

/** Cards shown per column on the board; every card is reachable from its stage list. */
export const COLUMN_LIMIT = 50;
export const LIST_PAGE = 50;
/** With no date chosen, an Applied card shows in Follow up this many days after it was applied or last followed up. */
export const FOLLOW_UP_DAYS = 7;
/** A card with no change for this long gets a suggestion to move it to Ghosted. */
export const QUIET_DAYS = 30;

/** Board columns: the stored stages, with Follow up (Applied cards whose follow-up date has come) after Applied. */
export const COLUMNS = ["saved", "preparing", "applied", "followup", "interviewing", "offer", "on_hold"] as const;
export type Column = (typeof COLUMNS)[number];
export const COLUMN_LABEL: Record<Column, string> = {
  saved: "Saved", preparing: "Ready", applied: "Applied", followup: "Follow up",
  interviewing: "Interviewing", offer: "Offer", on_hold: "Ghosted",
};
export const ACTIVE_STAGES = STAGES.filter((s) => s !== "closed") as Exclude<Stage, "closed">[];
const CARD = "*, job:jobs(id,title,company,location,assessments(result,created_at),document_versions(status))";

export type Sort = "due" | "updated" | "added";
export const SORTS: Record<Sort, string> = { due: "Next action due", updated: "Last updated", added: "Date added" };

/** Which board column a card shows in. An Applied card shows in Follow up from its follow-up date (India's calendar). */
export function columnOf(c: Pick<Application, "stage" | "follow_up_due_on">, now = new Date()): Column | "closed" {
  if (c.stage === "applied" && c.follow_up_due_on <= todayInIndia(now)) return "followup";
  return c.stage;
}

/** No reply for QUIET_DAYS after applying or interviewing: suggest Ghosted. Saved and Ready cards are waiting on the candidate, not the company. */
export function isQuiet(c: Pick<Application, "stage" | "updated_at">, now = new Date()) {
  return ["applied", "interviewing"].includes(c.stage) && now.getTime() - new Date(c.updated_at).getTime() >= QUIET_DAYS * 864e5;
}

// Restrict a query to one board column.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function inColumn(q: any, col: Column | "closed", today: string) {
  if (col === "applied") return q.eq("stage", "applied").gt("follow_up_due_on", today);
  if (col === "followup") return q.eq("stage", "applied").lte("follow_up_due_on", today);
  return q.eq("stage", col);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sorted(q: any, sort: Sort) {
  if (sort === "due") q = q.order("next_action_due", { ascending: true, nullsFirst: false });
  if (sort === "added") q = q.order("created_at", { ascending: false });
  return q.order("updated_at", { ascending: false }).order("id", { ascending: false });
}

export type Board = { columns: { column: Column; cards: BoardCard[]; total: number }[]; closedTotal: number };

/** The board: each column's first cards in the chosen order, with totals. Closed cards are counted, not shown. */
export async function listBoard(ctx: Ctx, sort: Sort = "due", now = new Date()): Promise<Board> {
  const today = todayInIndia(now);
  const columns = await Promise.all(COLUMNS.map(async (column) => {
    const res = await sorted(inColumn(ctx.supabase.from("applications").select(CARD, { count: "exact" }).eq("user_id", ctx.userId), column, today), sort).limit(COLUMN_LIMIT);
    if (res.error) throw new Error(`load ${column}: ` + res.error.message);
    return { column, cards: (res.data ?? []) as BoardCard[], total: (res.count as number | null) ?? 0 };
  }));
  const closed = await ctx.supabase.from("applications").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).eq("stage", "closed");
  if (closed.error) throw new Error("count closed: " + closed.error.message);
  return { columns, closedTotal: closed.count ?? 0 };
}

/** Only some columns of the board, for pages that need a few (Hunt's summary pill). Closed is not counted. */
export async function listColumns(ctx: Ctx, only: Column[], now = new Date()): Promise<Board> {
  const today = todayInIndia(now);
  const columns = await Promise.all(only.map(async (column) => {
    const res = await sorted(inColumn(ctx.supabase.from("applications").select(CARD, { count: "exact" }).eq("user_id", ctx.userId), column, today), "due").limit(COLUMN_LIMIT);
    if (res.error) throw new Error(`load ${column}: ` + res.error.message);
    return { column, cards: (res.data ?? []) as BoardCard[], total: (res.count as number | null) ?? 0 };
  }));
  return { columns, closedTotal: 0 };
}

/** One column's cards (or Closed), a page at a time, most recently updated first. */
export async function listStage(ctx: Ctx, column: string, cursor?: unknown, dir?: unknown, now = new Date()): Promise<Page<BoardCard> & { total: number }> {
  if (!([...COLUMNS, "closed"] as readonly string[]).includes(column)) throw new UserError("Unknown stage.");
  const col = column as Column | "closed";
  const today = todayInIndia(now);
  const count = await inColumn(ctx.supabase.from("applications").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId), col, today);
  if (count.error) throw new Error("count stage: " + count.error.message);
  const page = await keysetPage<BoardCard>("updated_at", LIST_PAGE, cursor, dir, ({ or, ascending, limit }) => {
    let q = inColumn(ctx.supabase.from("applications").select(CARD).eq("user_id", ctx.userId), col, today);
    if (or) q = q.or(or);
    return q.order("updated_at", { ascending }).order("id", { ascending }).limit(limit);
  }, "load stage");
  return { ...page, total: count.count ?? 0 };
}

export async function listAwaitingConfirmation(ctx: Ctx): Promise<BoardCard[]> {
  return must(
    await ctx.supabase.from("applications").select("*, job:jobs(id,title,company,location)")
      .eq("user_id", ctx.userId).eq("awaiting_confirmation", true)
      .or(`confirm_snoozed_until.is.null,confirm_snoozed_until.lt.${new Date().toISOString()}`)
      .order("external_opened_at", { ascending: false }).limit(100),
    "load pending",
  ) as BoardCard[];
}

async function getApp(ctx: Ctx, appId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(appId)) throw new UserError("That application was not found.");
  const res = await ctx.supabase.from("applications").select("*").eq("id", appId).eq("user_id", ctx.userId).maybeSingle();
  if (res.error) throw new Error("load card: " + res.error.message);
  const app = res.data as Application | null;
  if (!app) throw new UserError("That application was not found.");
  return app;
}

/**
 * Move a card and log it in one transaction. Closing needs an outcome; the note is optional.
 * Moving a submitted card back to Saved or Ready is a correction: its submission evidence
 * is cleared and the change is logged.
 */
export async function moveStage(ctx: Ctx, appId: string, stage: string, outcome?: string, note?: string) {
  if (!(STAGES as readonly string[]).includes(stage)) throw new UserError("Unknown stage.");
  if (stage === "closed" && !(OUTCOMES as readonly string[]).includes(outcome ?? "")) throw new UserError("Choose how this application ended.");
  const before = await getApp(ctx, appId);
  const res = await ctx.supabase.rpc("move_application", {
    p_application_id: appId, p_stage: stage, p_outcome: stage === "closed" ? outcome : null, p_note: (note ?? "").trim() || null,
  });
  if (res.error) throw new Error("move card: " + res.error.message);
  if (stage === "applied" && before.stage !== "applied") await trackEvent(ctx, "application_marked_applied", { how: "moved" });
  return res.data as Application;
}

/** Reopen a closed card into the stage it was closed from (Applied if that is not known). */
export async function reopen(ctx: Ctx, appId: string) {
  const app = await getApp(ctx, appId);
  if (app.stage !== "closed") return app;
  const last = await ctx.supabase.from("application_events").select("from_stage").eq("application_id", appId).eq("user_id", ctx.userId)
    .eq("to_stage", "closed").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (last.error) throw new Error("load history: " + last.error.message);
  const to = (last.data?.from_stage as Stage | null) ?? "applied";
  return moveStage(ctx, appId, to === "closed" ? "applied" : to);
}

/** Record that the candidate followed up an Applied card; restarts its follow-up clock. */
export async function markFollowedUp(ctx: Ctx, appId: string) {
  const app = await getApp(ctx, appId);
  if (app.stage !== "applied") throw new UserError("Only applications in Applied can be marked as followed up.");
  const res = await ctx.supabase.rpc("mark_followed_up", { p_application_id: appId });
  if (res.error) throw new Error("mark followed up: " + res.error.message);
}

/** One follow-up date a card has had, and how it ended. */
export type FollowUpDate = {
  id: string; application_id: string; due_on: string; set_by: "auto" | "you"; set_at: string;
  ended_at: string | null; ended_how: "followed_up" | "changed" | "left_applied" | null;
};
export type FollowUpStatus = "upcoming" | "due" | "missed" | "followed_up" | "changed" | "moved_on";

/**
 * How a follow-up date turned out, as of `today` (YYYY-MM-DD in India). A date that passed without
 * a follow-up is missed, whether it is still open or was changed after it passed.
 */
export function followUpStatus(d: Pick<FollowUpDate, "due_on" | "ended_at" | "ended_how">, today: string): FollowUpStatus {
  if (d.ended_how === "followed_up") return "followed_up";
  if (!d.ended_at) return d.due_on > today ? "upcoming" : d.due_on === today ? "due" : "missed";
  if (todayInIndia(new Date(d.ended_at)) > d.due_on) return "missed";
  return d.ended_how === "changed" ? "changed" : "moved_on";
}
export const FOLLOW_UP_STATUS_LABEL: Record<FollowUpStatus, string> = {
  upcoming: "Upcoming", due: "Due today", missed: "Missed", followed_up: "Followed up", changed: "Changed", moved_on: "Card moved on",
};

/** Each card's follow-up dates, newest first. */
export async function listFollowUpDates(ctx: Ctx, appIds: string[]): Promise<Map<string, FollowUpDate[]>> {
  const out = new Map<string, FollowUpDate[]>();
  if (appIds.length === 0) return out;
  const res = await ctx.supabase.from("follow_up_dates").select("*").eq("user_id", ctx.userId).in("application_id", appIds)
    .order("set_at", { ascending: false }).order("id", { ascending: false }).limit(2000);
  if (res.error) throw new Error("load follow-up dates: " + res.error.message);
  for (const d of (res.data ?? []) as FollowUpDate[]) out.set(d.application_id, [...(out.get(d.application_id) ?? []), d]);
  return out;
}

/** The latest a follow-up date can be chosen, in days from today. */
export const FOLLOW_UP_MAX_DAYS = 365;

/**
 * Choose when to follow up. A card not yet in Applied moves there first; today puts it in Follow up
 * now, a later date puts it in Applied until then. Every date is kept on the card.
 */
export async function setFollowUpDate(ctx: Ctx, appId: string, due: string, now = new Date()) {
  const d = validDate(due);
  if (!d) throw new UserError("Choose a follow-up date.");
  if (d === "invalid") throw new UserError("That date does not exist. Pick a date from the calendar.");
  const today = todayInIndia(now);
  const days = (Date.parse(d) - Date.parse(today)) / 864e5;
  // Earlier dates are allowed only to undo a change, so they cannot be picked, but they save.
  if (days > FOLLOW_UP_MAX_DAYS || days < -FOLLOW_UP_MAX_DAYS) throw new UserError("Choose a date within a year.");
  const app = await getApp(ctx, appId);
  if (app.stage === "closed") throw new UserError("Reopen this application before setting a follow-up date.");
  const res = await ctx.supabase.rpc("set_follow_up_date", { p_application_id: appId, p_due: d });
  if (res.error) throw new Error("set follow-up date: " + res.error.message);
  if (app.stage !== "applied") await trackEvent(ctx, "application_marked_applied", { how: "moved" });
  return res.data as Application;
}

/** Set or clear the current interview round, e.g. "Round 2: CEO" (up to 40 characters). */
export async function setInterviewRound(ctx: Ctx, appId: string, round: string) {
  const r = round.trim();
  if (r.length > 40) throw new UserError("Keep the round to 40 characters.");
  await getApp(ctx, appId);
  const res = await ctx.supabase.rpc("set_interview_round", { p_application_id: appId, p_round: r || null });
  if (res.error) throw new Error("save round: " + res.error.message);
}

/** A date and time typed in India's time ("2026-12-19T15:00", from a datetime-local field), as an instant; null when empty. */
export function indiaDateTime(s: string): string | null | "invalid" {
  if (!s.trim()) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return "invalid";
  const d = new Date(`${s}:00+05:30`);
  return Number.isNaN(d.getTime()) || validDate(s.slice(0, 10)) === "invalid" ? "invalid" : d.toISOString();
}

/** Set or clear when the next interview is. Reminders to prepare and to say thank you follow it. */
export async function setInterviewAt(ctx: Ctx, appId: string, local: string) {
  const at = indiaDateTime(local);
  if (at === "invalid") throw new UserError("That interview time does not exist. Pick it from the calendar.");
  await getApp(ctx, appId);
  const res = await ctx.supabase.rpc("set_interview_at", { p_application_id: appId, p_at: at });
  if (res.error) throw new Error("save interview time: " + res.error.message);
}

/** A real calendar date in YYYY-MM-DD form, or null. */
export function validDate(s: string): string | null | "invalid" {
  if (!s.trim()) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "invalid";
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : "invalid";
}

export async function setNextAction(ctx: Ctx, appId: string, text: string, due: string) {
  const dueDate = validDate(due);
  if (dueDate === "invalid") throw new UserError("That due date does not exist. Pick a date from the calendar.");
  await getApp(ctx, appId);
  const res = await ctx.supabase.rpc("set_next_action", { p_application_id: appId, p_text: text.trim().slice(0, 500) || null, p_due: dueDate });
  if (res.error) throw new Error("save next action: " + res.error.message);
}

export async function addNote(ctx: Ctx, appId: string, body: string) {
  await getApp(ctx, appId);
  const text = body.trim();
  if (!text) throw new UserError("The note is empty.");
  must(await ctx.supabase.from("notes").insert({ user_id: ctx.userId, application_id: appId, body: text.slice(0, 5000) }).select("id").single(), "add note");
}

/** The timeline shows at most this many entries of each kind, newest first. */
export const TIMELINE_PAGE = 50;

/** An application's history and notes, each a page at a time, newest first. */
export async function listTimeline(ctx: Ctx, appId: string, cursors: { events?: unknown; eventsDir?: unknown; notes?: unknown; notesDir?: unknown } = {}) {
  const [events, notes] = await Promise.all([
    keysetPage<{ id: string; created_at: string; kind: string; to_stage: string | null; detail: { reason?: string; outcome?: string; round?: string } | null }>("created_at", TIMELINE_PAGE, cursors.events, cursors.eventsDir, ({ or, ascending, limit }) => {
      let q = ctx.supabase.from("application_events").select("*").eq("application_id", appId).eq("user_id", ctx.userId);
      if (or) q = q.or(or);
      return q.order("created_at", { ascending }).order("id", { ascending }).limit(limit);
    }, "load history"),
    keysetPage<{ id: string; created_at: string; body: string }>("created_at", TIMELINE_PAGE, cursors.notes, cursors.notesDir, ({ or, ascending, limit }) => {
      let q = ctx.supabase.from("notes").select("*").eq("application_id", appId).eq("user_id", ctx.userId);
      if (or) q = q.or(or);
      return q.order("created_at", { ascending }).order("id", { ascending }).limit(limit);
    }, "load notes"),
  ]);
  return { events, notes };
}

/**
 * Called just before the candidate leaves for the employer's site. Records the
 * intent idempotently and keeps the card in Preparing. Opening a page is never
 * treated as a submission.
 */
export async function recordExternalOpen(ctx: Ctx, appId: string, rawUrl: string) {
  const check = safeEmployerUrl(rawUrl);
  if (!check.ok) throw new UserError(check.error);
  await getApp(ctx, appId);
  const res = await ctx.supabase.rpc("record_external_open", { p_application_id: appId, p_url: check.url });
  if (res.error) throw new Error("record employer visit: " + res.error.message);
  return check.url;
}

export type ConfirmationAnswer = "submitted" | "still_working" | "did_not_apply";

export async function answerConfirmation(ctx: Ctx, appId: string, answer: ConfirmationAnswer) {
  await getApp(ctx, appId);
  // One transaction per answer; repeating it (a double click or retry) records nothing more.
  // "Submitted" is the candidate's own report: it never implies the employer received or reviewed it.
  const res = await ctx.supabase.rpc("answer_confirmation", { p_application_id: appId, p_answer: answer });
  if (res.error) throw new Error("answer confirmation: " + res.error.message);
  if (answer === "submitted") await trackEvent(ctx, "application_marked_applied", { how: "confirmed" });
}

/** Submitted-stage cards the candidate has not confirmed themselves, e.g. moved to Applied by hand. */
export function needsConfirmation(app: Pick<Application, "stage" | "applied_provenance" | "awaiting_confirmation">) {
  if (app.applied_provenance === "candidate_confirmed") return false;
  return app.awaiting_confirmation || app.stage === "applied" || app.stage === "interviewing" || app.stage === "offer";
}

/** Whether the banner question should show now ("Still working" snoozes it for a few days). */
export function bannerDue(app: Pick<Application, "awaiting_confirmation" | "confirm_snoozed_until">, now = new Date()) {
  return app.awaiting_confirmation && (!app.confirm_snoozed_until || new Date(app.confirm_snoozed_until) <= now);
}
