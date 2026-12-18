import "server-only";
import { CV_FORMATS, draftProfileFromText, NO_RULES, unplacedHeadings, type ReaderRules } from "@/lib/cv/parse";
import { profileDataSchema, type ProfileData } from "@/lib/profile";
import { groupExperience } from "@/lib/profile-display";
import { isBuiltIn } from "@/lib/skills";
import { parseBoardInput } from "@/lib/sources/boards";
import { isUnnamed } from "@/lib/unnamed";
import { loadReaderRules } from "./learning-rules";
import type { Ctx } from "./types";

/**
 * Learning signals: where Job Hunter's own rules went wrong, measured from what candidates correct.
 * Everything here is worked out in code, with no AI. What is stored (see the learning_signals
 * migration) is numbers and short labels only: never a CV line, a draft's text, an email address, a
 * phone number or a link. Recording never gets in the candidate's way: a failure is logged and ignored.
 */

export type SignalType = "cv_heading_unmatched" | "cv_skill_added" | "cv_skill_removed" | "external_job_company" | "draft_edited";
export type Signal = { type: SignalType; label: string; display?: string; meta?: Record<string, string | number> };
export type CvMetrics = {
  file_ext: string; name_correct: boolean | null; headline_correct: boolean | null; dates_correct: boolean | null;
  skills_drafted: number; skills_kept: number; skills_removed: number; skills_added: number; roles_manual: number;
};

const LABEL_MAX = 80;
const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");
const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * A label safe to keep: one to six words, at most 80 characters, with no email address, link or run
 * of digits. Null for anything else. The database checks the same again.
 */
export function shortLabel(raw: string): string | null {
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s || s.length > LABEL_MAX || s.split(" ").length > 6) return null;
  if (/@|https?:|www\./i.test(s) || /\d[\d ()+-]{3,}\d/.test(s)) return null;
  return s;
}

/** "application/msword" → "doc"; anything not a CV format → "other". */
export const fileExtOf = (mime: string | null | undefined) => (mime && mime in CV_FORMATS ? CV_FORMATS[mime as keyof typeof CV_FORMATS] : "other");

/**
 * What the CV reader drafted against what the candidate approved: field by field, and the labels
 * worth reviewing. `cvText` is used only to find headings the reader could not place; only those
 * short headings leave this function.
 */
export function cvCorrection(drafted: ProfileData, approved: ProfileData, cvText: string, fileExt: string, rules: ReaderRules = NO_RULES): { metrics: CvMetrics; signals: Signal[] } {
  const roles = (d: ProfileData) => groupExperience(d.facts).flatMap((g) => (g.role ? [g.role] : []));
  const draftedRoles = roles(drafted);
  const approvedRoles = roles(approved);
  const draftedSkills = new Map(drafted.skills.map((s) => [key(s), s]));
  const approvedSkills = new Map(approved.skills.map((s) => [key(s), s]));
  const kept = [...draftedSkills.keys()].filter((k) => approvedSkills.has(k));
  const removed = [...draftedSkills.entries()].filter(([k]) => !approvedSkills.has(k)).map(([, s]) => s);
  const added = [...approvedSkills.entries()].filter(([k]) => !draftedSkills.has(k)).map(([, s]) => s);
  const roleKey = (r: { title: string; where: string }) => key(`${r.title} ${r.where}`);
  const draftedRoleKeys = new Set(draftedRoles.map(roleKey));
  const datesOf = (rs: { dates: string }[]) => rs.map((r) => key(r.dates)).filter(Boolean).sort().join("|");

  const metrics: CvMetrics = {
    file_ext: fileExt,
    name_correct: approved.full_name.trim() ? same(drafted.full_name, approved.full_name) : null,
    headline_correct: approved.headline.trim() || drafted.headline.trim() ? same(drafted.headline, approved.headline) : null,
    dates_correct: approvedRoles.length ? datesOf(draftedRoles) === datesOf(approvedRoles) : null,
    skills_drafted: draftedSkills.size,
    skills_kept: kept.length,
    skills_removed: removed.length,
    skills_added: added.length,
    roles_manual: approvedRoles.filter((r) => !draftedRoleKeys.has(roleKey(r))).length,
  };

  // The candidate's own name, employers and titles are never labels, even when set like a heading.
  const skip = [approved.full_name, drafted.full_name, ...[...draftedRoles, ...approvedRoles].flatMap((r) => [r.title, ...r.where.split(",")])];
  const signal = (type: SignalType, raw: string, meta: Signal["meta"] = {}): Signal[] => {
    const s = shortLabel(raw);
    return s ? [{ type, label: s.toLowerCase(), display: s, meta: { file_ext: fileExt, ...meta } }] : [];
  };
  const signals = [
    ...unplacedHeadings(cvText, skip, rules).flatMap((h) => signal("cv_heading_unmatched", h)),
    // Skills on our list are learned already; others are worth adding to it.
    ...added.filter((s) => !isBuiltIn(s)).slice(0, 20).flatMap((s) => signal("cv_skill_added", s)),
    ...removed.slice(0, 20).flatMap((s) => signal("cv_skill_removed", s)),
  ];
  return { metrics, signals };
}

/** An employer saved from outside the catalog: its name, and the site and board it was found on. The database skips ones the catalog has. */
export function externalJobSignal(company: string, sourceUrl: string | null): Signal | null {
  if (isUnnamed(company)) return null;
  const name = shortLabel(company);
  if (!name) return null;
  const meta: Record<string, string> = {};
  if (sourceUrl && URL.canParse(sourceUrl)) {
    meta.host = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, "").slice(0, 60);
    const board = parseBoardInput(sourceUrl);
    if (board) { meta.provider = board.provider; meta.board = board.board.slice(0, 60); }
  }
  return { type: "external_job_company", label: name.toLowerCase(), display: name, meta };
}

/** How much of a text changed, from 0 (none) to 1 (all), by words, so neither text needs keeping. */
export function editRatio(before: string, after: string): number {
  const a = before.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 2000);
  const b = after.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 2000);
  if (a.length + b.length === 0) return 0;
  // Longest common run of words in order, one row at a time.
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) row[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    prev = row;
  }
  return Math.round((1 - (2 * prev[b.length]) / (a.length + b.length)) * 100) / 100;
}

export const EDITED_ENOUGH = 0.15;

/** A draft the candidate changed noticeably before approving it: only its kind and how much changed. */
export function draftEditSignal(kind: "cover letter" | "answer", before: string, after: string): Signal | null {
  const ratio = editRatio(before, after);
  return ratio >= EDITED_ENOUGH ? { type: "draft_edited", label: kind, meta: { kind, edit_ratio: ratio } } : null;
}

/** Store numbers and labels for the signed-in candidate. Never throws. */
export async function recordLearning(ctx: Ctx, metrics: CvMetrics | null, signals: Signal[]): Promise<void> {
  if (!metrics && signals.length === 0) return;
  try {
    const res = await ctx.supabase.rpc("record_learning", { p_metrics: metrics, p_signals: signals.slice(0, 60) });
    if (res.error) console.error("[learning not recorded]", res.error.message.slice(0, 200));
  } catch (e) {
    console.error("[learning not recorded]", e instanceof Error ? e.message.slice(0, 200) : "unknown");
  }
}

/**
 * After a CV-based profile is approved: read the CV again with today's rules and compare with what
 * the candidate approved. The CV text is the one already stored with the upload; nothing new is kept.
 */
export async function recordCvCorrection(ctx: Ctx, cvId: string, approvedData: unknown): Promise<void> {
  try {
    const cv = await ctx.supabase.from("cv_documents").select("extracted_text, mime_type").eq("id", cvId).eq("user_id", ctx.userId).maybeSingle();
    const text = cv.data?.extracted_text as string | null | undefined;
    if (cv.error || !text) return;
    const approved = profileDataSchema.parse(approvedData);
    const rules = await loadReaderRules(ctx.supabase);
    const { metrics, signals } = cvCorrection(draftProfileFromText(text, new Date(), rules).data, approved, text, fileExtOf(cv.data?.mime_type as string | null), rules);
    await recordLearning(ctx, metrics, signals);
  } catch (e) {
    console.error("[learning not recorded]", e instanceof Error ? e.message.slice(0, 200) : "unknown");
  }
}
