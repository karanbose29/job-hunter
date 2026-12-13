import "server-only";
import { gapsIn } from "@/lib/prep/drafts";
import type { DocContent } from "./documents";
import { safeLink } from "./hunt-page";
import { listAnswers, type SavedAnswer } from "./prep";
import type { Ctx } from "./types";

/**
 * What the Chrome extension's side panel may show: applications in Ready with only the wording the
 * candidate approved, and only the saved answers they stand behind. Drafts are counted, never sent,
 * so nothing unchecked can be pasted into an employer's form from there.
 */
export type ReadyPackage = {
  /** The job's id, as used in links to Job Hunter and to mark it as applied. */
  id: string;
  title: string;
  company: string;
  external_url: string | null;
  cover_note: string | null;
  /** The approved CV lines, one a paragraph. */
  tailored_summary: string | null;
  documents: { label: string; path: string }[];
  /** Drafts still to approve on the Hunt page. */
  drafts: number;
};
export type ExtensionData = {
  packages: ReadyPackage[];
  answers: { question: string; answer: string }[];
  /** Answers left out because the candidate has not confirmed or finished them. */
  answersToFinish: number;
};

const SHOWN = 50;
type Doc = { id: string; kind: "cv_wording" | "cover_letter"; content: DocContent };
type Row = {
  employer_url: string | null;
  job: { id: string; title: string; company: string; source_url: string | null; approved: Doc[]; drafts: { id: string }[] };
};

/** Pay and notice questions come first: nearly every form in India asks them. */
const COMMON = [/\b(current|present)\b.*\b(ctc|salary|pay|compensation)\b/i, /\b(ctc|salary|pay|compensation)\b/i, /\bnotice\b/i];
const rank = (q: string) => { const i = COMMON.findIndex((r) => r.test(q)); return i < 0 ? COMMON.length : i; };

export function copyableAnswers(all: SavedAnswer[]): Pick<ExtensionData, "answers" | "answersToFinish"> {
  const usable = all.filter((a) => a.confidence === "verified" && a.answer.trim() && gapsIn(a.answer).length === 0);
  return {
    answers: usable.sort((a, b) => rank(a.question) - rank(b.question) || a.question.localeCompare(b.question)).map((a) => ({ question: a.question, answer: a.answer })),
    answersToFinish: all.length - usable.length,
  };
}

function toPackage({ employer_url, job }: Row): ReadyPackage {
  const latest = (kind: Doc["kind"]) => job.approved.find((d) => d.kind === kind);
  const letter = latest("cover_letter");
  const cv = latest("cv_wording");
  const lines = cv && "items" in cv.content ? (cv.content.accepted ?? []).flatMap((i) => ("items" in cv.content && cv.content.items[i]?.proposed) || []) : [];
  const file = (d: Doc, format: string) => `/jobs/${job.id}/documents/${d.id}?format=${format}`;
  return {
    id: job.id, title: job.title, company: job.company,
    external_url: safeLink(employer_url) ?? safeLink(job.source_url),
    cover_note: letter && "text" in letter.content ? letter.content.text : null,
    tailored_summary: lines.length ? lines.join("\n\n") : null,
    documents: [
      ...(cv ? [{ label: "Tailored CV (Word)", path: file(cv, "cv") }] : []),
      ...(letter ? [{ label: "Cover letter (Word)", path: file(letter, "docx") }] : []),
    ],
    drafts: job.drafts.length,
  };
}

export async function loadExtensionData(ctx: Ctx): Promise<ExtensionData> {
  const [ready, answers] = await Promise.all([
    ctx.supabase.from("applications")
      .select("employer_url, job:jobs!inner(id, title, company, source_url, approved:document_versions(id, kind, content), drafts:document_versions(id))")
      .eq("user_id", ctx.userId).eq("stage", "preparing")
      .eq("job.approved.status", "approved").eq("job.drafts.status", "draft")
      .order("created_at", { referencedTable: "job.approved", ascending: false })
      .order("updated_at", { ascending: false }).order("id").limit(SHOWN),
    listAnswers(ctx),
  ]);
  if (ready.error) throw new Error("load ready packages: " + ready.error.message);
  return { packages: ((ready.data ?? []) as unknown as Row[]).map(toPackage), ...copyableAnswers(answers) };
}
