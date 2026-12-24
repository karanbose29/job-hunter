import { addSkills, MAX_SKILL_LENGTH, MAX_SKILLS } from "@/lib/skills";
import { missingPreferences, prefillFromCv } from "@/lib/prefill";
import { CV_FORMATS, CV_FORMATS_LABEL, draftProfileFromText, extractCvText, inspectCv, MAX_CV_BYTES, sniffCvType } from "@/lib/cv/parse";
import { warningsLeft } from "@/lib/cv/warnings";
import { emptyProfile, preferencesSchema, profileDataSchema, type Preferences, type ProfileData } from "@/lib/profile";
import { trackEvent } from "@/lib/analytics-server";
import { listCvFiles } from "./account";
import { recordCvCorrection } from "./learning";
import { loadReaderRules } from "./learning-rules";
import { maybe, must, UserError, type Ctx } from "./types";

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

/** Replace any existing draft with a new one, atomically (one database function, under a per-user lock). */
export async function writeDraft(ctx: Ctx, data: ProfileData, preferences: Preferences, warnings: string[], sourceCvId: string | null) {
  const res = await ctx.supabase.rpc("replace_profile_draft", { p_data: data, p_preferences: preferences, p_warnings: warnings, p_source_cv_id: sourceCvId });
  if (res.error) throw new Error("save draft: " + res.error.message);
  return hydrate(res.data as Record<string, unknown>);
}

/** Per-user limits. The database enforces them (cv_limits() and admit_cv_upload()); these copies are for messages. */
export const MAX_CV_FILES = 30;
export const MAX_UPLOADS_PER_HOUR = 10;

export type UploadOutcome = { status: "parsed" | "no_text"; message: string };

type Attempt = { id: string; path: string };

/** Map admission refusals from the database to messages. */
function admissionError(message: string): UserError | Error {
  if (/too many uploads/.test(message)) return new UserError("You have tried several uploads recently. Please wait an hour and try again, or fill in your profile by hand.");
  if (/file limit/.test(message)) return new UserError(`You have uploaded the maximum of ${MAX_CV_FILES} CV files. Contact hello@job-hunter.tech if you need more.`);
  if (/storage limit/.test(message)) return new UserError("Your CV files use all of your storage allowance. Contact hello@job-hunter.tech if you need more.");
  if (/file too large/.test(message)) return new UserError("That file is larger than 5 MB.");
  if (/account is being deleted/.test(message)) return new UserError("Your account is being deleted, so no new files can be added.");
  return new Error("admit upload: " + message);
}

async function endAttempt(ctx: Ctx, attempt: Attempt, status: "rejected" | "failed", reason: string) {
  const res = await ctx.supabase.rpc("end_cv_upload", { p_attempt: attempt.id, p_status: status, p_reason: reason });
  if (res.error) console.error("end upload attempt", attempt.id, res.error.message);
}

/**
 * Remove stored CV files that have no CV record and no open reservation, e.g. left behind when an
 * earlier upload stored its file but failed to record it and also failed to clean up. Bounded by the
 * per-user file limit.
 */
export async function reconcileCvFiles(ctx: Ctx): Promise<string[]> {
  const files = await listCvFiles(ctx);
  if (files.length === 0) return [];
  const recorded = must(await ctx.supabase.from("cv_documents").select("storage_path").eq("user_id", ctx.userId), "load CV records") as { storage_path: string }[];
  const open = must(await ctx.supabase.from("cv_upload_attempts").select("path").eq("user_id", ctx.userId)
    .eq("status", "reserved").gt("expires_at", new Date().toISOString()), "load upload reservations") as { path: string }[];
  const keep = new Set([...recorded.map((r) => r.storage_path), ...open.map((r) => r.path)]);
  const orphans = files.filter((f) => !keep.has(f));
  if (orphans.length) {
    const { error } = await ctx.supabase.storage.from("cvs").remove(orphans);
    if (error) throw new Error("remove orphaned CV files: " + error.message);
  }
  return orphans;
}

/**
 * Check, read and store a CV file. In order: cheap checks; tidy up leftovers; admission by the database (counted
 * before any parsing, under a per-user lock, reserving the storage path); safety inspection;
 * text extraction in a worker that is terminated on timeout; then store and record.
 * A file that is refused, cannot be read or times out is never stored. A readable file with no
 * text (e.g. a scanned image) is kept, and the candidate is told so.
 */
export async function storeCv(ctx: Ctx, file: File): Promise<{ id: string; text: string | null }> {
  if (!file || file.size === 0) throw new UserError("Choose a CV file to upload.");
  if (file.size > MAX_CV_BYTES) throw new UserError("That file is larger than 5 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffCvType(bytes);
  if (!mime) {
    throw new UserError(`We can read ${CV_FORMATS_LABEL} files. Apple Pages and image files are not supported: export your CV as PDF or Word first, or fill in your profile by hand.`);
  }

  await reconcileCvFiles(ctx);
  const admitted = await ctx.supabase.rpc("admit_cv_upload", { p_bytes: bytes.length, p_ext: CV_FORMATS[mime] });
  if (admitted.error) throw admissionError(admitted.error.message);
  const attempt = admitted.data as Attempt;

  const problem = inspectCv(bytes, mime);
  if (problem) {
    await endAttempt(ctx, attempt, "rejected", problem);
    throw new UserError(problem);
  }
  const extracted = await extractCvText(bytes, mime);
  if (extracted.status === "failed") {
    await endAttempt(ctx, attempt, "failed", extracted.reason);
    throw new UserError(extracted.reason === "timed out" || extracted.reason === "used too much memory"
      ? "This file took too long to read, so it was not saved. Try saving it as a simpler PDF or Word file, or fill in your profile by hand."
      : "We could not read this file, so it was not saved. It may be damaged or password-protected. Try another copy, or fill in your profile by hand.");
  }

  const up = await ctx.supabase.storage.from("cvs").upload(attempt.path, bytes, { contentType: mime, upsert: false });
  if (up.error) {
    await endAttempt(ctx, attempt, "failed", "storage: " + up.error.message);
    throw new Error("upload CV: " + up.error.message);
  }
  const rec = await ctx.supabase.rpc("complete_cv_upload", {
    p_attempt: attempt.id, p_filename: file.name, p_mime: mime, p_parse_status: extracted.status, p_text: extracted.text || null,
  });
  if (rec.error) {
    // Do not leave a file without a record. If this removal also fails, reconcileCvFiles() removes it
    // on the next upload (the reservation is closed here, so the file is no longer protected).
    const removed = await ctx.supabase.storage.from("cvs").remove([attempt.path]);
    await endAttempt(ctx, attempt, "failed", "record: " + rec.error.message);
    if (removed.error) console.error("remove unrecorded CV", attempt.path, removed.error.message);
    throw new Error("record CV: " + rec.error.message);
  }
  return { id: (rec.data as { id: string }).id, text: extracted.status === "parsed" ? extracted.text : null };
}

/** Upload a CV and draft a profile from its text. */
export async function uploadCv(ctx: Ctx, file: File, accountName = ""): Promise<UploadOutcome> {
  const cv = await storeCv(ctx, file);
  const current = await getProfileState(ctx);
  const prefs = current.approved?.preferences ?? preferencesSchema.parse({});
  if (cv.text !== null) {
    // With the rules an admin approved from learning signals, so a new one applies to this upload.
    const draft = draftProfileFromText(cv.text, new Date(), await loadReaderRules(ctx.supabase), { accountName, fileName: file.name });
    await writeDraft(ctx, draft.data, prefillFromCv(prefs, draft.data), draft.warnings, cv.id);
    return { status: "parsed", message: "We read your CV and drafted a profile. Check every field before approving." };
  }
  const reason = "We kept your file, but could not find any text in it. It may be a scanned image. Please fill in your profile by hand. The file is private to you and is removed if you delete your account.";
  await writeDraft(ctx, current.approved?.data ?? emptyProfile(), prefs, [reason], cv.id);
  return { status: "no_text", message: reason };
}

export async function startManualDraft(ctx: Ctx) {
  const current = await getProfileState(ctx);
  if (current.draft) return current.draft;
  return writeDraft(ctx, current.approved?.data ?? emptyProfile(), current.approved?.preferences ?? preferencesSchema.parse({}), [], null);
}

/**
 * Save the draft. `checked` is the part the candidate just saved: only the CV reader's notes about
 * that part are cleared, so the rest stay on the list until they have been looked at.
 */
export async function saveDraft(ctx: Ctx, data: ProfileData, preferences: Preferences, checked: string | null = null) {
  const { draft } = await getProfileState(ctx);
  if (!draft) throw new UserError("There is no draft to save. Start editing your profile again.");
  must(
    await ctx.supabase.from("profile_versions").update({ data, preferences, warnings: warningsLeft(draft.warnings, checked) })
      .eq("id", draft.id).eq("status", "draft").select("id").single(),
    "save draft",
  );
}

/** Throw away the draft. An approved profile, if there is one, stays in use; approved versions are never deleted here. */
export async function discardDraft(ctx: Ctx) {
  const { draft } = await getProfileState(ctx);
  if (!draft) throw new UserError("There is no draft to discard.");
  must(await ctx.supabase.from("profile_versions").delete().eq("id", draft.id).eq("status", "draft").select("id").single(), "discard draft");
}

export async function approveDraft(ctx: Ctx) {
  const { draft } = await getProfileState(ctx);
  if (!draft) throw new UserError("There is no draft to approve.");
  if (!draft.data.full_name.trim()) throw new UserError("Add your name before approving.");
  if (draft.data.facts.length === 0 && draft.data.skills.length === 0) {
    throw new UserError("Add at least one experience line or skill before approving.");
  }
  const missing = missingPreferences(draft.preferences);
  if (missing.length) throw new UserError(`Choose ${missing.map((m) => m === "roles" ? "the roles you want" : "where you want to work").join(" and ")} before approving. They decide which jobs you see.`);
  // Approval and the start of the free period happen together, in one database function.
  const res = await ctx.supabase.rpc("approve_profile_draft", { p_id: draft.id });
  if (res.error) throw new Error("approve profile: " + res.error.message);
  await trackEvent(ctx, "cv_saved", { from: draft.source_cv_id ? "upload" : "typed" });
  // How well the CV reader did, from what the candidate changed: numbers and short labels only.
  if (draft.source_cv_id) await recordCvCorrection(ctx, draft.source_cv_id, draft.data);
}

/**
 * Change part of an approved profile in one step. Approved versions never change, so this approves
 * a new version with the change and everything else the same. Refused while a draft is open: the
 * change belongs in the draft, which must not be lost or approved by accident.
 */
async function approveChange(ctx: Ctx, change: (approved: ProfileVersion) => Partial<Pick<ProfileVersion, "data" | "preferences">> | null): Promise<boolean> {
  const { draft, approved } = await getProfileState(ctx);
  if (draft) throw new UserError("You have a draft profile open. Reload this page and make the change in the draft.");
  if (!approved) throw new UserError("Approve your profile first.");
  const next = change(approved);
  if (!next) return false;
  // The database allows one draft and one row per version, so a draft started meanwhile is refused here.
  const made = await ctx.supabase.from("profile_versions").insert({
    user_id: ctx.userId, version: approved.version + 1, status: "draft", data: approved.data, preferences: approved.preferences, ...next, warnings: [], source_cv_id: approved.source_cv_id,
  }).select("id").single();
  if (made.error?.code === "23505") throw new UserError("Your profile was just changed somewhere else. Reload this page and try again.");
  if (made.error) throw new Error("save profile change: " + made.error.message);
  const res = await ctx.supabase.rpc("approve_profile_draft", { p_id: made.data.id });
  if (res.error) {
    await ctx.supabase.from("profile_versions").delete().eq("id", made.data.id).eq("status", "draft");
    throw new Error("approve profile change: " + res.error.message);
  }
  return true;
}

/** Change what the candidate is looking for on their approved profile. */
export async function updatePreferences(ctx: Ctx, change: Partial<Preferences>): Promise<{ changed: boolean; rolesChanged: boolean }> {
  let rolesChanged = false;
  const changed = await approveChange(ctx, (approved) => {
    const parsed = preferencesSchema.safeParse({ ...approved.preferences, ...change });
    if (!parsed.success) throw new UserError("That is too long or not one of the choices.");
    const next = parsed.data;
    // Hunt needs roles and a place to look: once chosen, they can be changed but not emptied.
    for (const k of ["desired_roles", "locations"] as const) {
      if (k in change && !next[k] && approved.preferences[k]) throw new UserError(k === "desired_roles" ? "Keep at least one role. They decide which jobs you see." : "Keep at least one location. It decides which jobs you see.");
    }
    if ((Object.keys(next) as (keyof Preferences)[]).every((k) => next[k] === approved.preferences[k])) return null;
    rolesChanged = next.desired_roles !== approved.preferences.desired_roles;
    return { preferences: next };
  });
  return { changed, rolesChanged };
}

/** Replace the skills on the candidate's approved profile. The rest of their CV details stay the same. */
export async function updateSkills(ctx: Ctx, skills: string[]): Promise<{ changed: boolean }> {
  const changed = await approveChange(ctx, (approved) => {
    const next = addSkills([], skills.join("\n"));
    if (next.length > MAX_SKILLS) throw new UserError(`Keep to ${MAX_SKILLS} skills.`);
    if (next.some((s) => s.length > MAX_SKILL_LENGTH)) throw new UserError(`Keep each skill under ${MAX_SKILL_LENGTH} characters.`);
    if (next.length === 0 && approved.data.facts.length === 0) throw new UserError("Keep at least one skill, as your profile has no experience lines.");
    if (next.join("\n") === approved.data.skills.join("\n")) return null;
    return { data: { ...approved.data, skills: next } };
  });
  return { changed };
}

/**
 * Replace the CV part of the approved profile with one the candidate has just reviewed. Refused if
 * the profile changed since `baseId`, the version they reviewed it against.
 */
export async function updateCvData(ctx: Ctx, baseId: string, change: (current: ProfileData) => ProfileData): Promise<{ changed: boolean }> {
  const changed = await approveChange(ctx, (approved) => {
    if (approved.id !== baseId) throw new UserError("Your profile changed since you looked at these changes. Reload this page and try again.");
    const data = change(approved.data);
    return JSON.stringify(data) === JSON.stringify(approved.data) ? null : { data };
  });
  return { changed };
}

export async function getAccount(ctx: Ctx) {
  const data = maybe(await ctx.supabase.from("accounts").select("trial_started_at, created_at").eq("user_id", ctx.userId).maybeSingle(), "load account");
  return data as { trial_started_at: string | null; created_at: string } | null;
}

export function trialEndsAt(startedAt: string | null): Date | null {
  if (!startedAt) return null;
  return new Date(new Date(startedAt).getTime() + 30 * 24 * 60 * 60 * 1000);
}

/** Remove every file in this person's CV folder, a page at a time, until none is left. */
async function removeAllCvFiles(ctx: Ctx) {
  for (let round = 0; round < 20; round++) {
    const files = await listCvFiles(ctx);
    if (files.length === 0) return;
    const { error } = await ctx.supabase.storage.from("cvs").remove(files.slice(0, 100));
    if (error) throw new Error("remove CV files: " + error.message);
  }
  throw new Error("remove CV files: still files left");
}

/**
 * A fresh start: delete every CV file and its text, and every profile version (draft and approved),
 * with the fit checks and prepared documents made from them. Jobs, applications, notes, contacts,
 * credits and the free period stay. Files go first, then the records, then any file an upload
 * already under way stored in between.
 */
export async function deleteCvAndProfile(ctx: Ctx) {
  await removeAllCvFiles(ctx);
  const { error } = await ctx.supabase.rpc("delete_my_cv_and_profile");
  if (error) throw new Error("delete CV and profile: " + error.message);
  await removeAllCvFiles(ctx);
}

