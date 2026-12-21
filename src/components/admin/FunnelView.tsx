import Link from "next/link";
import { AutoSubmitSelect } from "@/components/admin/AutoSubmit";
import { pct, type Funnel } from "@/lib/admin-funnel";
import { NONE, type Facet } from "@/lib/admin-people";

/** /admin's Funnel tab: how many people reach each step, by folder and join link. Counts only. */
export function FunnelView({ f, batch, source, batches, sources, withTests, tests, posthog }: { f: Funnel; batch: string; source: string; batches: Facet[]; sources: Facet[]; withTests: boolean; tests: number; posthog: string | null }) {
  const all = f.steps[0].n;
  const select = (id: string, label: string, value: string, none: string, opts: Facet[]) => (
    <span className="grid gap-1">
      <label htmlFor={`fn-${id}`} className="hint">{label}</label>
      <AutoSubmitSelect id={`fn-${id}`} name={id} defaultValue={value} className="select min-h-10 w-full sm:w-56">
        <option value="">All</option>
        <option value={NONE}>{none}</option>
        {opts.map((o) => <option key={o.value} value={o.value}>{o.value} ({o.n})</option>)}
      </AutoSubmitSelect>
    </span>
  );
  return (
    <div className="space-y-4">
      <form className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap" aria-label="Filter the funnel">
        <input type="hidden" name="tab" value="funnel" />
        {select("batch", "Folder", batch, "No folder", batches)}
        {select("source", "Join link", source, "No join link", sources)}
        <span className="grid gap-1">
          <label htmlFor="fn-kind" className="hint">Accounts</label>
          <AutoSubmitSelect id="fn-kind" name="kind" defaultValue={withTests ? "all" : ""} className="select min-h-10 w-full sm:w-56">
            <option value="">Real accounts only</option>
            <option value="all">Include test accounts{tests ? ` (${tests})` : ""}</option>
          </AutoSubmitSelect>
        </span>
        <button className="btn min-h-10 justify-self-start">Apply</button>
        {(batch || source || withTests) && <Link href="/admin?tab=funnel" className="btn-link text-sm self-center">Reset</Link>}
      </form>

      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {f.steps.map((s, i) => (
          <li key={s.key} className="card space-y-2">
            <h3 className="text-sm font-medium"><span className="hint tabular-nums">{i + 1}.</span> {s.label}</h3>
            <p className="text-2xl font-semibold tabular-nums">{s.n.toLocaleString("en-IN")}</p>
            <div className="h-1.5 overflow-hidden rounded-full bg-border" aria-hidden="true">
              <div className="h-full bg-accent" style={{ width: `${all > 0 ? Math.round((s.n / all) * 100) : 0}%` }} />
            </div>
            <p className="hint tabular-nums">{i === 0 ? "Everyone" : `${pct(s.ofPrev)} of step ${i} · ${pct(s.ofAll)} of all`}</p>
            <p className="hint">{s.hint}</p>
          </li>
        ))}
      </ol>

      <div className="grid gap-3 sm:grid-cols-2">
        <section className="card">
          <h3 className="text-sm font-medium">Active in the last 7 days</h3>
          <p className="mt-1 tabular-nums"><span className="text-2xl font-semibold">{f.active7d.toLocaleString("en-IN")}</span> <span className="hint">{all > 0 ? `${pct(f.active7d / all)} of everyone` : ""}</span></p>
          <p className="hint mt-1">Signed in, or changed a job&apos;s stage or a document, in the last 7 days.</p>
        </section>
        <section className="card">
          <h3 className="text-sm font-medium">Applications tracked</h3>
          <p className="mt-1 tabular-nums"><span className="text-2xl font-semibold">{f.applications.toLocaleString("en-IN")}</span> <span className="hint">{f.applicationsApplied.toLocaleString("en-IN")} marked applied</span></p>
          <p className="hint mt-1">Every job saved on Track, by the people above.</p>
        </section>
      </div>
      <section className="card flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">Session length and replays</h3>
          <p className="hint mt-1">{posthog ? "In PostHog: how long visits last, where people get stuck, and the steps above as events. Recordings hide all text and typing." : "Shown in PostHog once its key and project id are set in Vercel."}</p>
        </div>
        {posthog && <a href={posthog} target="_blank" rel="noopener noreferrer" className="btn min-h-10">Open PostHog<span className="sr-only"> (opens in a new tab)</span></a>}
      </section>
      <p className="hint">Counts only, from what Job Hunter already stores; people in the bin are left out{withTests ? "" : ", and so are test accounts (mark them in each person's panel on the Users tab)"}.</p>
    </div>
  );
}
