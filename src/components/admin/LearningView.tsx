import { FILE_NAMES, pct, SIGNAL_NAMES, type LearningSummary } from "@/lib/admin-learning";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * /admin's Learning tab, read only: how often the CV reader's draft was kept, by file type, and how
 * many labels 3 or more people produced. Reviewing the labels comes later.
 */
export function LearningView({ l }: { l: LearningSummary }) {
  return (
    <div className="space-y-4">
      <section className="card space-y-3" aria-labelledby="acc-h">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="acc-h" className="text-base">CV reader accuracy</h2>
          {l.since && <p className="hint">Profiles approved from a CV since {day(l.since)}</p>}
        </div>
        {l.accuracy.length === 0 ? <p className="hint">No CV-based profiles approved yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left hint">
                <tr><th className="py-1 pr-4 font-normal">File type</th><th className="pr-4 font-normal">CVs</th><th className="pr-4 font-normal">Name kept</th><th className="pr-4 font-normal">Headline kept</th><th className="pr-4 font-normal">Dates kept</th><th className="pr-4 font-normal">Skills kept</th><th className="pr-4 font-normal">Skills added</th><th className="font-normal">Jobs typed in</th></tr>
              </thead>
              <tbody>
                {l.accuracy.map((a) => (
                  <tr key={a.file_ext} className="border-t border-border">
                    <td className="py-1.5 pr-4">{FILE_NAMES[a.file_ext] ?? a.file_ext}</td><td className="pr-4">{a.cvs}</td>
                    <td className="pr-4">{pct(a.name)}</td><td className="pr-4">{pct(a.headline)}</td><td className="pr-4">{pct(a.dates)}</td>
                    <td className="pr-4">{pct(a.skills_kept)}</td><td className="pr-4">{a.skills_added}</td><td>{a.roles_manual}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint text-sm">Kept means the candidate approved what the reader drafted unchanged. Accounts being deleted or in the bin are left out.</p>
      </section>

      <section className="card space-y-3" aria-labelledby="ready-h">
        <h2 id="ready-h" className="text-base">Ready for review</h2>
        {l.ready.length === 0 ? <p className="hint">Nothing yet. A label shows here once 3 or more different people have produced it.</p> : (
          <ul className="space-y-2 text-sm">
            {l.ready.map((t) => (
              <li key={t.type} className="flex flex-wrap items-baseline justify-between gap-2">
                <span>{SIGNAL_NAMES[t.type] ?? t.type}</span>
                <span className="hint tabular-nums">{t.labels} {t.labels === 1 ? "label" : "labels"}{t.top && <>, most often &ldquo;{t.top.label}&rdquo; ({t.top.people} people)</>}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="hint text-sm">Only short labels are kept, never CV text, drafts, names, emails or phone numbers, and none for more than 180 days.</p>
      </section>
    </div>
  );
}
