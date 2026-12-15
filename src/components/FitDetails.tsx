import type { Assessment } from "@/lib/fit/assess";

/** Strengths with their evidence, gaps and unknowns of one fit check, behind a toggle. */
export function FitDetails({ result, summary = "See strengths and gaps", level = 3 }: { result: Assessment; summary?: string; /** Heading level, under the page's own headings. */ level?: 3 | 4 }) {
  const H = level === 3 ? "h3" : "h4";
  return (
    <details className="space-y-3">
      <summary className="link cursor-pointer">{summary}</summary>
      <div className="pt-2">
        <H className="font-semibold text-ok">Strengths with evidence ({result.strengths.length})</H>
        <ul className="list-disc pl-5 space-y-1">
          {result.strengths.map((s, i) => (
            <li key={i}>{s.requirement}<br /><span className="hint">Evidence: {s.evidence.map((e) => e.text).join(" | ")}</span></li>
          ))}
        </ul>
      </div>
      <div>
        <H className="font-semibold text-warn">Gaps ({result.gaps.length})</H>
        <ul className="list-disc pl-5 space-y-1">
          {result.gaps.map((g, i) => <li key={i}>{g.requirement}<br /><span className="hint">{g.note}</span></li>)}
        </ul>
      </div>
      {result.unknowns.length > 0 && (
        <div>
          <H className="font-semibold">Unknown</H>
          <ul className="list-disc pl-5 space-y-1">
            {result.unknowns.map((u, i) => <li key={i}><strong>{u.topic}:</strong> {u.note}</li>)}
          </ul>
        </div>
      )}
    </details>
  );
}

/** The colour for a fit percentage: green when strong, amber when low. */
export const fitTone = (percent: number) => (percent >= 70 ? "text-ok" : percent >= 40 ? "" : "text-warn");
