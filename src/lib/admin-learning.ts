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
