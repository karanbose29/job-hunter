import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { draftProfileFromText } from "@/lib/cv/parse";
import { emptyProfile, type ProfileData } from "@/lib/profile";
import { cvCorrection, fileExtOf, type CvMetrics } from "./learning";
import { loadReaderRules } from "./learning-rules";

/**
 * CV replay: the CV reader, with the learning rules in use today, reads again every stored CV and is
 * compared with the profile the candidate first approved from it. Only totals leave this function:
 * CV text and profiles stay in memory for one page and are never logged or kept. No AI.
 */
export type ReplaySource = "nightly_cron" | "manual_admin";
type Counts = { n: number; name: [number, number]; headline: [number, number]; dates: [number, number]; drafted: number; kept: number; added: number };
export type ReplayTotals = { all: Counts; byExt: Record<string, Counts> };

const zero = (): Counts => ({ n: 0, name: [0, 0], headline: [0, 0], dates: [0, 0], drafted: 0, kept: 0, added: 0 });
export const emptyTotals = (): ReplayTotals => ({ all: zero(), byExt: {} });

function add(c: Counts, m: CvMetrics) {
  c.n++;
  for (const k of ["name", "headline", "dates"] as const) {
    const v = m[`${k}_correct`];
    if (v !== null) { c[k][1]++; if (v) c[k][0]++; }
  }
  c.drafted += m.skills_drafted;
  c.kept += m.skills_kept;
  c.added += m.skills_added;
}

/** Count one CV's comparison in. */
export function addToTotals(t: ReplayTotals, m: CvMetrics) {
  add(t.all, m);
  add((t.byExt[m.file_ext] ??= zero()), m);
}

const pct = (right: number, of: number) => (of ? Math.round((right / of) * 10000) / 100 : null);
function scores(c: Counts) {
  const s = {
    name_accuracy_pct: pct(...c.name), headline_accuracy_pct: pct(...c.headline), dates_accuracy_pct: pct(...c.dates),
    // Of the skills the reader drafted, how many the candidate kept; of the skills they approved, how many it drafted.
    skills_kept_pct: pct(c.kept, c.drafted), skills_found_pct: pct(c.kept, c.kept + c.added),
  };
  const known = Object.values(s).filter((v): v is number => v !== null);
  return { ...s, overall_accuracy_pct: known.length ? Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 100) / 100 : null };
}

/** The row kept for a run: numbers only. */
export function replayRow(t: ReplayTotals, o: { source: ReplaySource; parserVersion: string; activeRules: number }) {
  return {
    run_source: o.source, parser_version: o.parserVersion.slice(0, 40), active_rules_count: o.activeRules, profiles_evaluated: t.all.n,
    ...scores(t.all),
    by_file_ext: Object.fromEntries(Object.entries(t.byExt).sort(([a], [b]) => a.localeCompare(b)).slice(0, 12)
      .map(([ext, c]) => [ext.slice(0, 10), { n: c.n, overall: scores(c).overall_accuracy_pct }])),
  };
}

/** An approved profile as stored, with any missing field filled so the comparison never throws. */
function asProfile(raw: unknown): ProfileData | null {
  if (!raw || typeof raw !== "object") return null;
  const p = { ...emptyProfile(), ...(raw as Partial<ProfileData>) };
  return Array.isArray(p.skills) && Array.isArray(p.facts) && typeof p.full_name === "string" && typeof p.headline === "string" ? p : null;
}

type Row = { cv_id: string; mime_type: string | null; extracted_text: string | null; approved: unknown };
const PAGE = 50;

/**
 * Read every stored CV again, a page at a time, within budgetMs, and keep one row of totals.
 * `complete` is false when time ran out first; the row then covers the CVs read so far.
 */
export async function runCvReplay(o: { anon: SupabaseClient; secret: string; source: ReplaySource; budgetMs?: number; now?: Date }) {
  const started = Date.now();
  const budget = o.budgetMs ?? 40_000;
  const rules = await loadReaderRules(o.anon);
  const activeRules = Object.keys(rules.headings).length + rules.skills.add.length + rules.skills.suppress.length;
  const totals = emptyTotals();
  let after: string | null = null;
  let complete = false;
  let skipped = 0;
  while (Date.now() - started < budget) {
    const page = await o.anon.rpc("cv_replay_batch", { p_secret: o.secret, p_after: after, p_limit: PAGE });
    if (page.error) throw new Error(`replay page: ${page.error.message.slice(0, 120)}`);
    const rows = (page.data ?? []) as Row[];
    for (const r of rows) {
      const approved = asProfile(r.approved);
      if (!approved || !r.extracted_text) { skipped++; continue; }
      try {
        const drafted = draftProfileFromText(r.extracted_text, o.now ?? new Date(), rules).data;
        addToTotals(totals, cvCorrection(drafted, approved, r.extracted_text, fileExtOf(r.mime_type), rules).metrics);
      } catch {
        skipped++;
      }
    }
    if (rows.length < PAGE) { complete = true; break; }
    after = rows[rows.length - 1].cv_id;
  }
  const row = replayRow(totals, { source: o.source, parserVersion: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local", activeRules });
  const saved = await o.anon.rpc("cv_replay_record", { p_secret: o.secret, p_run: row });
  if (saved.error) throw new Error(`replay record: ${saved.error.message.slice(0, 120)}`);
  return { evaluated: totals.all.n, skipped, complete, overall: row.overall_accuracy_pct, activeRules };
}
