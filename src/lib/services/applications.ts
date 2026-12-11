import { z } from "zod";
import { safeEmployerUrl } from "@/lib/url";
import { keysetPage, type Page } from "./paging";
import { must, STAGES, UserError, type Ctx, type Stage } from "./types";

export type Job = {
  id: string; title: string; company: string; location: string | null; source_url: string | null;
  compensation: string | null; description: string; created_at: string;
};
export type Application = {
  id: string; job_id: string; stage: Stage; closed_reason: string | null; next_action: string | null;
  next_action_due: string | null; employer_url: string | null; awaiting_confirmation: boolean;
  external_opened_at: string | null; applied_at: string | null; applied_provenance: string | null;
  created_at: string; updated_at: string;
};
export type BoardCard = Application & { job: Pick<Job, "id" | "title" | "company" | "location"> };

const jobInput = z.object({
  title: z.string().trim().min(1, "Add the job title.").max(300),
  company: z.string().trim().min(1, "Add the company name.").max(300),
  location: z.string().trim().max(200).optional().default(""),
  source_url: z.string().trim().max(2000).optional().default(""),
  compensation: z.string().trim().max(200).optional().default(""),
  description: z.string().trim().max(30000).optional().default(""),
});

async function logEvent(ctx: Ctx, applicationId: string, kind: string, extra: { from_stage?: Stage | null; to_stage?: Stage | null; provenance?: string; detail?: object } = {}) {
  const res = await ctx.supabase.from("application_events").insert({
    user_id: ctx.userId, application_id: applicationId, kind,
    from_stage: extra.from_stage ?? null, to_stage: extra.to_stage ?? null,
    provenance: extra.provenance ?? "candidate_reported", detail: extra.detail ?? {},
  });
  if (res.error) throw new Error("log event: " + res.error.message);
}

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
  const found = await getJobWithApplication(ctx, jobId);
  if (!found) throw new UserError("That job was not found.");
  const next = {
    title: v.title, company: v.company, location: v.location || null,
    source_url: sourceUrl, compensation: v.compensation || null, description: v.description,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => (found.job[k] ?? null) !== next[k]);
  if (changed.length === 0) return { job: found.job, changed };
  const job = must(
    await ctx.supabase.from("jobs").update(next).eq("id", jobId).eq("user_id", ctx.userId).select("*").single(),
    "update job",
  ) as Job;
  if (changed.some((k) => k === "title" || k === "location" || k === "description")) {
    // A fit check compares the old title, location and description; it would now be misleading.
    const del = await ctx.supabase.from("assessments").delete().eq("job_id", jobId).eq("user_id", ctx.userId);
    if (del.error) throw new Error("clear fit check: " + del.error.message);
  }
  if (found.application) {
    if (changed.includes("source_url")) {
      must(
        await ctx.supabase.from("applications").update({ employer_url: sourceUrl, updated_at: new Date().toISOString() })
          .eq("id", found.application.id).select("id").single(),
        "update card link",
      );
    }
    await logEvent(ctx, found.application.id, "job_edited", { detail: { fields: changed } });
  }
  return { job, changed };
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

/** The board shows at most this many cards, most recently updated first. */
/** Cards shown per column on the board; every card is reachable from its stage list. */
export const COLUMN_LIMIT = 50;
export const LIST_PAGE = 50;
export const ACTIVE_STAGES = STAGES.filter((s) => s !== "closed") as Exclude<Stage, "closed">[];
const CARD = "*, job:jobs(id,title,company,location)";

export type Board = { columns: { stage: Stage; cards: BoardCard[]; total: number }[]; closedTotal: number };

/** The board: each active stage's most recently updated cards, with totals. Closed cards are counted, not shown. */
export async function listBoard(ctx: Ctx): Promise<Board> {
  const columns = await Promise.all(ACTIVE_STAGES.map(async (stage) => {
    const res = await ctx.supabase.from("applications").select(CARD, { count: "exact" }).eq("user_id", ctx.userId).eq("stage", stage)
      .order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(COLUMN_LIMIT);
    if (res.error) throw new Error(`load ${stage}: ` + res.error.message);
    return { stage: stage as Stage, cards: (res.data ?? []) as BoardCard[], total: res.count ?? 0 };
  }));
  const closed = await ctx.supabase.from("applications").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).eq("stage", "closed");
  if (closed.error) throw new Error("count closed: " + closed.error.message);
  return { columns, closedTotal: closed.count ?? 0 };
}

/** One stage's cards (including Closed), a page at a time, most recently updated first. */
export async function listStage(ctx: Ctx, stage: string, cursor?: unknown, dir?: unknown): Promise<Page<BoardCard> & { total: number }> {
  if (!(STAGES as readonly string[]).includes(stage)) throw new UserError("Unknown stage.");
  const count = await ctx.supabase.from("applications").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).eq("stage", stage);
  if (count.error) throw new Error("count stage: " + count.error.message);
  const page = await keysetPage<BoardCard>("updated_at", LIST_PAGE, cursor, dir, ({ or, ascending, limit }) => {
    let q = ctx.supabase.from("applications").select(CARD).eq("user_id", ctx.userId).eq("stage", stage);
    if (or) q = q.or(or);
    return q.order("updated_at", { ascending }).order("id", { ascending }).limit(limit);
  }, "load stage");
  return { ...page, total: count.count ?? 0 };
}

export async function listAwaitingConfirmation(ctx: Ctx): Promise<BoardCard[]> {
  return must(
    await ctx.supabase.from("applications").select("*, job:jobs(id,title,company,location)")
      .eq("user_id", ctx.userId).eq("awaiting_confirmation", true).order("external_opened_at", { ascending: false }).limit(100),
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
 * Move a card and log it in one transaction. Moving a submitted card back to Saved or
 * Preparing is a correction: its submission evidence is cleared and the change is logged.
 */
export async function moveStage(ctx: Ctx, appId: string, stage: string, closedReason?: string) {
  if (!(STAGES as readonly string[]).includes(stage)) throw new UserError("Unknown stage.");
  const reason = (closedReason ?? "").trim();
  if (stage === "closed" && !reason) throw new UserError("Choose a reason for closing this application.");
  await getApp(ctx, appId);
  const res = await ctx.supabase.rpc("move_stage", { p_application_id: appId, p_stage: stage, p_reason: reason || null });
  if (res.error) throw new Error("move card: " + res.error.message);
  return res.data as Application;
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
    keysetPage<{ id: string; created_at: string; kind: string; to_stage: string | null; detail: { reason?: string } | null }>("created_at", TIMELINE_PAGE, cursors.events, cursors.eventsDir, ({ or, ascending, limit }) => {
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
  if (answer === "submitted") {
    const res = await ctx.supabase.rpc("confirm_submission", { p_application_id: appId });
    if (res.error) throw new Error("confirm submission: " + res.error.message);
    // Which documents were used is asked separately, per document; nothing is relabelled here.
    return;
  }
  if (answer === "did_not_apply") {
    must(await ctx.supabase.from("applications").update({ awaiting_confirmation: false, updated_at: new Date().toISOString() })
      .eq("id", appId).eq("user_id", ctx.userId).select("id").single(), "update");
    await logEvent(ctx, appId, "did_not_apply");
    return;
  }
  // still_working: stop asking for now; the question comes back the next time they open the employer's site.
  must(await ctx.supabase.from("applications").update({ awaiting_confirmation: false, updated_at: new Date().toISOString() })
    .eq("id", appId).eq("user_id", ctx.userId).select("id").single(), "update");
  await logEvent(ctx, appId, "still_working");
}
