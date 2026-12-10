import { randomUUID } from "node:crypto";
import { DOCX_MIME, draftProfileFromText, extractCvText, inspectDocx, MAX_CV_BYTES, sniffCvType } from "@/lib/cv/parse";
import { emptyProfile, preferencesSchema, profileDataSchema, type Preferences, type ProfileData } from "@/lib/profile";
import { must, UserError, type Ctx } from "./types";

export type ProfileVersion = {
  id: string; version: number; status: "draft" | "approved"; data: ProfileData; preferences: Preferences;
  warnings: string[]; source_cv_id: string | null; created_at: string; approved_at: string | null;
};

function hydrate(row: Record<string, unknown>): ProfileVersion {
  return {
    ...(row as unknown as ProfileVersion),
    data: profileDataSchema.parse(row.data),
    preferences: preferencesSchema.parse(row.preferences ?? {}),
    warnings: (row.warnings as string[]) ?? [],
  };
}

export async function getProfileState(ctx: Ctx) {
  const rows = must(
    await ctx.supabase.from("profile_versions").select("*").eq("user_id", ctx.userId).order("version", { ascending: false }).limit(20),
    "load profile",
  ).map(hydrate);
  return {
    draft: rows.find((r) => r.status === "draft") ?? null,
    approved: rows.find((r) => r.status === "approved") ?? null,
  };
}

export async function getApprovedProfile(ctx: Ctx) {
  const { approved } = await getProfileState(ctx);
  return approved;
}

async function nextVersion(ctx: Ctx) {
  const { data } = await ctx.supabase.from("profile_versions").select("version").eq("user_id", ctx.userId)
    .order("version", { ascending: false }).limit(1);
  return (data?.[0]?.version ?? 0) + 1;
}

/** Replace any existing draft with a new one. */
async function writeDraft(ctx: Ctx, data: ProfileData, preferences: Preferences, warnings: string[], sourceCvId: string | null) {
  await ctx.supabase.from("profile_versions").delete().eq("user_id", ctx.userId).eq("status", "draft");
  const row = must(
    await ctx.supabase.from("profile_versions").insert({
      user_id: ctx.userId, version: await nextVersion(ctx), status: "draft",
      data, preferences, warnings, source_cv_id: sourceCvId,
    }).select("*").single(),
    "save draft",
  );
  return hydrate(row);
}

/** Per-user limits, also enforced by the database and storage policies (see the account-safety migration). */
export const MAX_CV_FILES = 30;
export const MAX_UPLOADS_PER_HOUR = 10;

export type UploadOutcome = { status: "parsed" | "no_text" | "failed"; message: string };

export async function uploadCv(ctx: Ctx, file: File): Promise<UploadOutcome> {
  if (!file || file.size === 0) throw new UserError("Choose a CV file to upload.");
  if (file.size > MAX_CV_BYTES) throw new UserError("That file is larger than 5 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffCvType(bytes);
  if (!mime) throw new UserError("Only PDF and Word (.docx) files are supported.");

  // Reject unsafe Word files before anything is stored.
  if (mime === DOCX_MIME) {
    const problem = inspectDocx(bytes);
    if (problem) throw new UserError(problem);
  }
  // Read the file first, in memory; only then store it, so a failed read leaves nothing behind.
  const extracted = await extractCvText(bytes, mime);

  const ext = mime === "application/pdf" ? "pdf" : "docx";
  const path = `${ctx.userId}/${randomUUID()}.${ext}`;
  const up = await ctx.supabase.storage.from("cvs").upload(path, bytes, { contentType: mime, upsert: false });
  if (up.error) {
    if (/row-level security|policy/i.test(up.error.message)) throw new UserError(`You have uploaded the maximum of ${MAX_CV_FILES} CV files. Contact hello@job-hunter.tech if you need more.`);
    throw new Error("upload CV: " + up.error.message);
  }
  const rec = await ctx.supabase.from("cv_documents").insert({
    user_id: ctx.userId, storage_path: path, filename: file.name.slice(0, 200) || `cv.${ext}`, mime_type: mime,
    size_bytes: file.size, parse_status: extracted.status, extracted_text: extracted.text || null,
  }).select("id").single();
  if (rec.error) {
    // Do not leave an orphaned file in storage if the record could not be saved.
    await ctx.supabase.storage.from("cvs").remove([path]);
    if (/too many uploads/i.test(rec.error.message)) throw new UserError("You have uploaded several CVs in the last hour. Please wait a while and try again.");
    throw new Error("record CV: " + rec.error.message);
  }
  const cv = rec.data as { id: string };

  const current = await getProfileState(ctx);
  const prefs = current.approved?.preferences ?? preferencesSchema.parse({});
  if (extracted.status === "parsed") {
    const draft = draftProfileFromText(extracted.text);
    await writeDraft(ctx, draft.data, prefs, draft.warnings, cv.id);
    return { status: "parsed", message: "We read your CV and drafted a profile. Check every field before approving." };
  }
  const reason = extracted.status === "no_text"
    ? "We could not find any text in this file. It may be a scanned image. Please fill in your profile by hand."
    : "We could not read this file. Please fill in your profile by hand.";
  await writeDraft(ctx, current.approved?.data ?? emptyProfile(), prefs, [reason], cv.id);
  return { status: extracted.status, message: reason };
}

export async function startManualDraft(ctx: Ctx) {
  const current = await getProfileState(ctx);
  if (current.draft) return current.draft;
  return writeDraft(ctx, current.approved?.data ?? emptyProfile(), current.approved?.preferences ?? preferencesSchema.parse({}), [], null);
}

export async function saveDraft(ctx: Ctx, data: ProfileData, preferences: Preferences) {
  const { draft } = await getProfileState(ctx);
  if (!draft) throw new UserError("There is no draft to save. Start editing your profile again.");
  must(
    await ctx.supabase.from("profile_versions").update({ data, preferences, warnings: [] })
      .eq("id", draft.id).eq("status", "draft").select("id").single(),
    "save draft",
  );
}

export async function approveDraft(ctx: Ctx) {
  const { draft } = await getProfileState(ctx);
  if (!draft) throw new UserError("There is no draft to approve.");
  if (!draft.data.full_name.trim()) throw new UserError("Add your name before approving.");
  if (draft.data.facts.length === 0 && draft.data.skills.length === 0) {
    throw new UserError("Add at least one experience line or skill before approving.");
  }
  must(
    await ctx.supabase.from("profile_versions").update({ status: "approved", approved_at: new Date().toISOString() })
      .eq("id", draft.id).eq("status", "draft").select("id").single(),
    "approve profile",
  );
  const trial = await ctx.supabase.rpc("start_trial_if_needed");
  if (trial.error) throw new Error("start trial: " + trial.error.message);
}

export async function getAccount(ctx: Ctx) {
  const { data } = await ctx.supabase.from("accounts").select("trial_started_at, created_at").eq("user_id", ctx.userId).maybeSingle();
  return data as { trial_started_at: string | null; created_at: string } | null;
}

export function trialEndsAt(startedAt: string | null): Date | null {
  if (!startedAt) return null;
  return new Date(new Date(startedAt).getTime() + 30 * 24 * 60 * 60 * 1000);
}
