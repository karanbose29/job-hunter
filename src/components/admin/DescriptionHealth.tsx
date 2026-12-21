import { PROVIDER_LABEL, type FeedProvider } from "@/lib/sources/boards";

export type DescriptionHealthRow = { provider: string; jobs: number; missing: number; short: number };

/** The admin function's rows as numbers (counts arrive as bigint strings). */
export function readDescriptionHealth(data: unknown): DescriptionHealthRow[] {
  return (Array.isArray(data) ? data : []).map((r: Record<string, unknown>) => ({
    provider: String(r.provider ?? ""), jobs: Number(r.jobs ?? 0), missing: Number(r.missing ?? 0), short: Number(r.short ?? 0),
  }));
}

/**
 * Open catalog jobs with no description, or under 200 characters, by board. Such jobs get no fit
 * %, so a board that stops sending descriptions shows here first.
 */
export function DescriptionHealth({ rows }: { rows: DescriptionHealthRow[] }) {
  const bad = rows.filter((r) => r.missing + r.short > 0);
  return (
    <section className="card max-w-4xl space-y-3" aria-labelledby="desc-health" data-testid="description-health">
      <h2 id="desc-health" className="text-base font-medium">Catalog description health</h2>
      <p className="hint">Open jobs with no description, or under 200 characters, get no fit %: Jobs and Hunt show them as &ldquo;open to check&rdquo;. SmartRecruiters descriptions are read from each posting, up to 150 a morning.</p>
      {rows.length === 0 ? <p className="hint">No open catalog jobs.</p> : (
        <table className="w-full text-sm tabular-nums">
          <thead><tr className="text-left text-secondary"><th className="font-medium">Board</th><th className="font-medium">Open jobs</th><th className="font-medium">No description</th><th className="font-medium">Under 200 characters</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.provider}>
                <td>{PROVIDER_LABEL[r.provider as FeedProvider] ?? r.provider}</td>
                <td>{r.jobs.toLocaleString("en-IN")}</td>
                <td className={r.missing ? "text-warn font-semibold" : ""}>{r.missing.toLocaleString("en-IN")}</td>
                <td className={r.short ? "text-warn font-semibold" : ""}>{r.short.toLocaleString("en-IN")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > 0 && bad.length === 0 && <p className="hint">Every open job has a description.</p>}
    </section>
  );
}
