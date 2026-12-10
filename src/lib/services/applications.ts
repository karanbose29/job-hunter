import { z } from "zod";
import { safeEmployerUrl } from "@/lib/url";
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

/** Add a job the candidate pasted, and a Saved card for it. */
export async function addJob(ctx: Ctx, input: z.input<typeof jobInput>) {
  const parsed = jobInput.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const v = parsed.data;
  let sourceUrl: string | null = null;
  if (v.source_url) {
    const check = safeEmployerUrl(v.source_url);
    if (!check.ok) throw new UserError(check.error);
    sourceUrl = check.url;
  }
  const job = must(
    await ctx.supabase.from("jobs").insert({
      user_id: ctx.userId, title: v.title, company: v.company, location: v.location || null,
      source_url: sourceUrl, compensation: v.compensation || null, description: v.description,
    }).select("*").single(),
    "add job",
  ) as Job;
  const app = must(
    await ctx.supabase.from("applications").upsert(
      { user_id: ctx.userId, job_id: job.id, stage: "saved", employer_url: sourceUrl },
      { onConflict: "user_id,job_id", ignoreDuplicates: false },
    ).select("*").single(),
    "create card",
  ) as Application;
  await logEvent(ctx, app.id, "created", { to_stage: "saved" });
  return { job, application: app };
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
  if (changed.includes("description")) {
    // A fit check compares the old description; it would now be misleading.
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

export async function getJobWithApplication(ctx: Ctx, jobId: string) {
  const job = (await ctx.supabase.from("jobs").select("*").eq("id", jobId).eq("user_id", ctx.userId).maybeSingle()).data as Job | null;
  if (!job) return null;
  const application = (await ctx.supabase.from("applications").select("*").eq("job_id", jobId).eq("user_id", ctx.userId).maybeSingle()).data as Application | null;
  return { job, application };
}

export async function listBoard(ctx: Ctx): Promise<BoardCard[]> {
  return must(
    await ctx.supabase.from("applications").select("*, job:jobs(id,title,company,location)")
      .eq("user_id", ctx.userId).order("updated_at", { ascending: false }),
    "load board",
  ) as BoardCard[];
}

export async function listAwaitingConfirmation(ctx: Ctx): Promise<BoardCard[]> {
  return must(
    await ctx.supabase.from("applications").select("*, job:jobs(id,title,company,location)")
      .eq("user_id", ctx.userId).eq("awaiting_confirmation", true).order("external_opened_at", { ascending: false }),
    "load pending",
  ) as BoardCard[];
}

async function getApp(ctx: Ctx, appId: string) {
  const app = (await ctx.supabase.from("applications").select("*").eq("id", appId).eq("user_id", ctx.userId).maybeSingle()).data as Application | null;
  if (!app) throw new UserError("That application was not found.");
  return app;
}

export async function moveStage(ctx: Ctx, appId: string, stage: string, closedReason?: string) {
  if (!(STAGES as readonly string[]).includes(stage)) throw new UserError("Unknown stage.");
  const to = stage as Stage;
  const app = await getApp(ctx, appId);
  if (app.stage === to) return app;
  const reason = (closedReason ?? "").trim();
  if (to === "closed" && !reason) throw new UserError("Choose a reason for closing this application.");
  const patch: Record<string, unknown> = {
    stage: to, closed_reason: to === "closed" ? reason.slice(0, 200) : null, updated_at: new Date().toISOString(),
  };
  // Moving a card to Applied by hand is recorded as a manual move, not a confirmed submission.
  if (to === "applied" && !app.applied_at) {
    patch.applied_at = new Date().toISOString();
    patch.applied_provenance = "manual_move";
    patch.awaiting_confirmation = false;
  }
  const updated = must(await ctx.supabase.from("applications").update(patch).eq("id", appId).eq("user_id", ctx.userId).select("*").single(), "move card") as Application;
  await logEvent(ctx, appId, "stage_changed", { from_stage: app.stage, to_stage: to, provenance: "manual", detail: to === "closed" ? { reason } : {} });
  return updated;
}

export async function setNextAction(ctx: Ctx, appId: string, text: string, due: string) {
  await getApp(ctx, appId);
  const action = text.trim().slice(0, 500) || null;
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null;
  must(await ctx.supabase.from("applications").update({ next_action: action, next_action_due: dueDate, updated_at: new Date().toISOString() })
    .eq("id", appId).eq("user_id", ctx.userId).select("id").single(), "save next action");
  await logEvent(ctx, appId, "next_action_set", { provenance: "manual", detail: { next_action: action, due: dueDate } });
}

export async function addNote(ctx: Ctx, appId: string, body: string) {
  await getApp(ctx, appId);
  const text = body.trim();
  if (!text) throw new UserError("The note is empty.");
  must(await ctx.supabase.from("notes").insert({ user_id: ctx.userId, application_id: appId, body: text.slice(0, 5000) }).select("id").single(), "add note");
}

export async function listTimeline(ctx: Ctx, appId: string) {
  const [events, notes] = await Promise.all([
    ctx.supabase.from("application_events").select("*").eq("application_id", appId).eq("user_id", ctx.userId).order("created_at", { ascending: false }),
    ctx.supabase.from("notes").select("*").eq("application_id", appId).eq("user_id", ctx.userId).order("created_at", { ascending: false }),
  ]);
  return { events: events.data ?? [], notes: notes.data ?? [] };
}

/**
 * Called just before the candidate leaves for the employer's site. Records the
 * intent idempotently and keeps the card in Preparing. Opening a page is never
 * treated as a submission.
 */
export async function recordExternalOpen(ctx: Ctx, appId: string, rawUrl: string) {
  const check = safeEmployerUrl(rawUrl);
  if (!check.ok) throw new UserError(check.error);
  const app = await getApp(ctx, appId);
  const toPreparing = app.stage === "saved";
  must(await ctx.supabase.from("applications").update({
    employer_url: check.url,
    stage: toPreparing ? "preparing" : app.stage,
    awaiting_confirmation: app.applied_at ? false : true,
    external_opened_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("id", appId).eq("user_id", ctx.userId).select("id").single(), "record employer visit");
  if (!app.external_opened_at || toPreparing) {
    await logEvent(ctx, appId, "employer_site_opened", { from_stage: app.stage, to_stage: toPreparing ? "preparing" : app.stage, detail: { url: check.url } });
  }
  return check.url;
}

export type ConfirmationAnswer = "submitted" | "still_working" | "did_not_apply";

export async function answerConfirmation(ctx: Ctx, appId: string, answer: ConfirmationAnswer) {
  const app = await getApp(ctx, appId);
  if (answer === "submitted") {
    const res = await ctx.supabase.rpc("confirm_submission", { p_application_id: appId });
    if (res.error) throw new Error("confirm submission: " + res.error.message);
    // Documents prepared for this job are now marked as submitted with it.
    await ctx.supabase.from("document_versions").update({ usage_label: "submitted" })
      .eq("job_id", app.job_id).eq("user_id", ctx.userId).eq("status", "approved");
    return;
  }
  if (answer === "did_not_apply") {
    must(await ctx.supabase.from("applications").update({ awaiting_confirmation: false, updated_at: new Date().toISOString() })
      .eq("id", appId).eq("user_id", ctx.userId).select("id").single(), "update");
    await logEvent(ctx, appId, "did_not_apply");
    return;
  }
  // still_working: keep asking on later visits, but record the answer.
  await logEvent(ctx, appId, "still_working");
}
