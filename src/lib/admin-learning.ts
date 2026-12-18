/** /admin's Learning tab: what admin_learning_summary returns, read defensively, and its wording. */

export type FileAccuracy = {
  file_ext: string; cvs: number; name: number | null; headline: number | null; dates: number | null;
  skills_kept: number | null; skills_added: number; roles_manual: number;
};
export type ReadyType = { type: string; labels: number; top: { label: string; people: number } | null };
export type LearningSummary = { since: string | null; accuracy: FileAccuracy[]; ready: ReadyType[] };

/** What each kind of label is, in the words the tab uses. */
export const SIGNAL_NAMES: Record<string, string> = {
  cv_heading_unmatched: "Headings the CV reader missed",
  cv_skill_added: "Skills candidates added that are not on our list",
  cv_skill_removed: "Skills candidates removed",
  external_job_company: "Employers saved from outside the catalog",
  draft_edited: "Drafts candidates rewrote before approving",
};

export const FILE_NAMES: Record<string, string> = { pdf: "PDF", docx: "Word (.docx)", doc: "Word (.doc)", odt: "OpenDocument", rtf: "RTF", txt: "Plain text", other: "Other" };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const int = (v: unknown) => num(v) ?? 0;

export function readLearning(raw: unknown): LearningSummary {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
  return {
    since: typeof r.since === "string" ? r.since : null,
    accuracy: list(r.accuracy).map((a) => ({
      file_ext: String(a.file_ext ?? "other"), cvs: int(a.cvs), name: num(a.name), headline: num(a.headline), dates: num(a.dates),
      skills_kept: num(a.skills_kept), skills_added: int(a.skills_added), roles_manual: int(a.roles_manual),
    })),
    ready: list(r.ready).map((t) => {
      const top = t.top && typeof t.top === "object" ? (t.top as Record<string, unknown>) : null;
      return { type: String(t.type ?? ""), labels: int(t.labels), top: top && typeof top.label === "string" ? { label: top.label, people: int(top.people) } : null };
    }),
  };
}

/** "94%", or a dash when nothing was measured. */
export const pct = (v: number | null) => (v === null ? "—" : `${v}%`);

export type QueueRow = { type: string; label: string; display: string; people: number; events: number; lastSeen: string | null; meta: Record<string, unknown> };
export type RuleRow = { id: string; label: string; detail: string; active: boolean };
export type LearningRules = { headings: RuleRow[]; skills: RuleRow[] };

/** The queue filters, in the order the tab shows them. */
export const QUEUE_FILTERS: [string, string][] = [
  ["", "All"], ["cv_heading_unmatched", "Headings"], ["cv_skill_added", "Skills added"], ["cv_skill_removed", "Skills removed"],
  ["external_job_company", "Missing companies"], ["draft_edited", "Rewritten drafts"],
];
export const readQueueFilter = (v: unknown) => (typeof v === "string" && QUEUE_FILTERS.some(([k]) => k === v) ? v : "");

/** The sections a heading can start, as the CV reader names them, with the words the tab uses. */
export const SECTION_NAMES: [string, string][] = [
  ["skills", "Skills"], ["summary", "Summary"], ["experience", "Experience"], ["education", "Education"],
  ["certifications", "Certifications"], ["achievements", "Achievements"], ["projects", "Projects"], ["other", "Other (languages, interests)"],
];

export function readQueue(raw: unknown): QueueRow[] {
  return (Array.isArray(raw) ? raw : []).filter((r): r is Record<string, unknown> => !!r && typeof r === "object").map((r) => ({
    type: String(r.signal_type ?? ""), label: String(r.normalized_label ?? ""), display: String(r.display_label ?? r.normalized_label ?? ""),
    people: int(r.people), events: int(r.events), lastSeen: typeof r.last_seen === "string" ? r.last_seen : null,
    meta: r.sample_meta && typeof r.sample_meta === "object" ? (r.sample_meta as Record<string, unknown>) : {},
  })).filter((r) => r.type && r.label);
}

export function readRules(raw: unknown): LearningRules {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rows = (v: unknown, detail: (x: Record<string, unknown>) => string) => (Array.isArray(v) ? v : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && typeof x.id === "string")
    .map((x) => ({ id: x.id as string, label: String(x.label ?? ""), detail: detail(x), active: x.active === true }));
  const section = (k: unknown) => SECTION_NAMES.find(([v]) => v === k)?.[1] ?? String(k ?? "");
  return {
    headings: rows(r.headings, (x) => `starts ${section(x.section)}`),
    skills: rows(r.skills, (x) => (x.action === "suppress" ? "not taken from CV text" : "looked for in CVs")),
  };
}

/** One night's (or one Run now's) CV replay: totals only. */
export type ReplayRun = {
  at: string; source: string; version: string; rules: number; cvs: number;
  name: number | null; headline: number | null; dates: number | null; kept: number | null; found: number | null; overall: number | null;
  byExt: [string, { n: number; overall: number | null }][];
};
const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export function readReplayRuns(raw: unknown): ReplayRun[] {
  return (Array.isArray(raw) ? raw : []).filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && typeof r.created_at === "string").map((r) => ({
    at: r.created_at as string, source: String(r.run_source ?? ""), version: String(r.parser_version ?? ""),
    rules: int(r.active_rules_count), cvs: int(r.profiles_evaluated),
    name: numOrNull(r.name_accuracy_pct), headline: numOrNull(r.headline_accuracy_pct), dates: numOrNull(r.dates_accuracy_pct),
    kept: numOrNull(r.skills_kept_pct), found: numOrNull(r.skills_found_pct), overall: numOrNull(r.overall_accuracy_pct),
    byExt: Object.entries(r.by_file_ext && typeof r.by_file_ext === "object" ? (r.by_file_ext as Record<string, { n?: unknown; overall?: unknown }>) : {})
      .map(([ext, v]) => [ext, { n: int(v?.n), overall: numOrNull(v?.overall) }] as [string, { n: number; overall: number | null }]),
  }));
}

/** "+2.1 points", "−0.4 points" or "no change", between two runs' overall scores. */
export function replayDelta(now: number | null, before: number | null): string | null {
  if (now === null || before === null) return null;
  const d = Math.round((now - before) * 10) / 10;
  return d === 0 ? "no change" : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} points`;
}
