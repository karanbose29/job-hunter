import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { addCatalogAction, setCatalogActiveAction, syncCatalogAction } from "@/app/admin/actions";
import { filterCatalog, healthText, isFailing, SOURCE_FILTERS, sourceTotals, type SourceFilter, type Sources } from "@/lib/admin-sources";
import { boardUrl, companyFromBoard, PROVIDER_LABEL } from "@/lib/sources/boards";
import { channelByUrl } from "@/lib/sources/channels";

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "never";
const n = (count: number, one: string, many: string) => `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;
const href = (f: SourceFilter, q: string) => `/admin?tab=sources${f === "all" ? "" : `&sf=${f}`}${q ? `&sq=${encodeURIComponent(q)}` : ""}`;

/** /admin's Sources tab: Job Hunter's company list with health and controls, and what candidates follow. */
export function SourcesView({ s, filter, q, here, enabled }: { s: Sources; filter: SourceFilter; q: string; here: string; enabled: boolean }) {
  const t = sourceTotals(s);
  const rows = filterCatalog(s.catalog, filter, q);
  const back = <input type="hidden" name="back" value={here} />;
  return (
    <div className="grid max-w-4xl gap-4">
      <p className="hint tabular-nums">
        {n(t.companies, "company", "companies")} on Job Hunter&apos;s list ({t.active} read each morning) · {t.openJobs.toLocaleString("en-IN")} open {t.openJobs === 1 ? "job" : "jobs"} ·{" "}
        <Link href={href("failing", "")} className="link">{t.failing} failing</Link> · {n(t.followedBoards, "board", "boards")} and {n(t.feeds, "feed", "feeds")} followed by candidates · last read {when(t.lastRead)}
      </p>
      {!enabled && <p className="notice notice-warn" role="status">The morning run is off here (JOB_SOURCES_ENABLED is not 1), so nothing is read on schedule. Sync now still works.</p>}

      <nav className="flex flex-wrap gap-2" aria-label="Filter sources">
        {(Object.keys(SOURCE_FILTERS) as SourceFilter[]).map((f) => (
          <Link key={f} href={href(f, q)} aria-current={f === filter ? "page" : undefined} className={`btn ${f === filter ? "btn-primary" : ""}`}>
            {SOURCE_FILTERS[f]}
          </Link>
        ))}
      </nav>

      {filter !== "feeds" && (
        <section className="card space-y-3" aria-labelledby="src-catalog">
          <h2 id="src-catalog" className="text-base font-medium">Job Hunter&apos;s company list</h2>
          <p className="hint">Each company here is read every morning, and its jobs are matched to every candidate&apos;s profile. Pause one that keeps failing or has closed.</p>
          <form method="get" action="/admin" className="flex flex-wrap items-end gap-2" role="search">
            <input type="hidden" name="tab" value="sources" />
            {filter !== "all" && <input type="hidden" name="sf" value={filter} />}
            <span className="grid min-w-0 flex-1 gap-1">
              <label htmlFor="src-q" className="hint">Search by company or board name</label>
              <input id="src-q" name="sq" defaultValue={q} className="input min-h-11" />
            </span>
            <button type="submit" className="btn">Search</button>
          </form>
          {rows.length === 0 ? <p className="hint">No companies match.</p> : (
            <ul className="space-y-2">
              {rows.map((c) => (
                <li key={c.id} className="rounded-md border border-border p-3 space-y-2">
                  <p className="font-medium break-words">
                    {c.company} <a href={boardUrl(c.provider, c.board)} className="link hint font-normal" target="_blank" rel="noreferrer">{PROVIDER_LABEL[c.provider]} · {c.board}</a>
                  </p>
                  <p className={`tabular-nums ${c.active && isFailing(c) ? "text-sm" : "hint"}`} style={c.active && isFailing(c) ? { color: "var(--warn)" } : undefined}>
                    {healthText(c)} · {c.open_jobs} open {c.open_jobs === 1 ? "job" : "jobs"} · read {when(c.last_checked_at)}
                    {c.active && isFailing(c) && c.last_error ? ` · ${c.last_error}` : ""}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <form>
                      {back}
                      <input type="hidden" name="company" value={c.id} />
                      <SubmitButton formAction={syncCatalogAction} className="btn">Sync now</SubmitButton>
                    </form>
                    <form>
                      {back}
                      <input type="hidden" name="company" value={c.id} />
                      <input type="hidden" name="name" value={c.company} />
                      <input type="hidden" name="active" value={c.active ? "off" : "on"} />
                      <SubmitButton formAction={setCatalogActiveAction} className="btn">{c.active ? "Pause" : "Resume"}</SubmitButton>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <details className="border-t border-border pt-3">
            <summary className="btn cursor-pointer w-fit">Add a company…</summary>
            <form className="mt-3 flex flex-wrap items-end gap-2">
              {back}
              <span className="grid min-w-0 flex-1 basis-64 gap-1">
                <label htmlFor="add-board" className="hint">Board link, or the board&apos;s name</label>
                <input id="add-board" name="board" required placeholder="https://jobs.lever.co/acme" autoComplete="off" className="input min-h-11" />
              </span>
              <span className="grid gap-1">
                <label htmlFor="add-provider" className="hint">Provider (if you typed a name)</label>
                <select id="add-provider" name="provider" defaultValue="" className="input min-h-11">
                  <option value="">From the link</option>
                  {Object.entries(PROVIDER_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </span>
              <span className="grid min-w-0 flex-1 basis-48 gap-1">
                <label htmlFor="add-name" className="hint">Company name (optional)</label>
                <input id="add-name" name="name" maxLength={200} placeholder={companyFromBoard("acme-labs")} autoComplete="off" className="input min-h-11" />
              </span>
              <SubmitButton formAction={addCatalogAction} className="btn btn-primary">Add and read</SubmitButton>
            </form>
            <p className="hint mt-1">It is read straight away, so you can see it works. Candidates get matching jobs from the next morning run.</p>
          </details>
        </section>
      )}

      {(filter === "all" || filter === "feeds" || filter in PROVIDER_LABEL) && (
        <section className="card space-y-3" aria-labelledby="src-followed">
          <h2 id="src-followed" className="text-base font-medium">Boards candidates follow</h2>
          <p className="hint">Company boards candidates added themselves, by company, with how many follow each. Add a popular one to the list above so everyone gets its jobs.</p>
          {(() => {
            const followed = s.followed.filter((f) => !(filter in PROVIDER_LABEL) || f.provider === filter)
              .filter((f) => !q || f.company.toLowerCase().includes(q.toLowerCase()) || f.board.includes(q.toLowerCase()));
            return followed.length === 0 ? <p className="hint">None yet.</p> : (
              <ul className="space-y-2">
                {followed.map((f) => (
                  <li key={`${f.provider}:${f.board}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border p-3">
                    <span className="min-w-0 flex-1">
                      <span className="font-medium break-words">{f.company}</span>{" "}
                      <span className="hint">{PROVIDER_LABEL[f.provider]} · {f.board}</span>
                      <span className="hint block tabular-nums">
                        {f.followers} {f.followers === 1 ? "follower" : "followers"}{f.failing ? ` · failing for ${f.failing}` : ""} · read {when(f.last_checked_at)}
                      </span>
                    </span>
                    {f.in_catalog ? <span className="hint">On the list</span> : (
                      <form>
                        {back}
                        <input type="hidden" name="board" value={f.board} />
                        <input type="hidden" name="provider" value={f.provider} />
                        <input type="hidden" name="name" value={f.company} />
                        <SubmitButton formAction={addCatalogAction} className="btn">Add to list</SubmitButton>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            );
          })()}
        </section>
      )}

      {(filter === "all" || filter === "feeds") && (
        <section className="card space-y-3" aria-labelledby="src-feeds">
          <h2 id="src-feeds" className="text-base font-medium">Feeds</h2>
          <ul className="space-y-2">
            {s.channels.map((c) => {
              const ch = channelByUrl(c.url);
              return (
                <li key={c.url} className="rounded-md border border-border p-3">
                  <span className="font-medium">{ch ? `${ch.site}: ${ch.name}` : c.url}</span>
                  <span className="hint block tabular-nums">
                    Suggested by Job Hunter · {c.followers} {c.followers === 1 ? "follower" : "followers"}{c.failing ? ` · failing for ${c.failing}` : ""} · read {when(c.last_checked_at)}
                  </span>
                </li>
              );
            })}
            <li className="rounded-md border border-border p-3">
              <span className="font-medium">Candidates&apos; own feeds and Google Alerts</span>
              <span className="hint block tabular-nums">
                {s.own_feeds.feeds} {s.own_feeds.feeds === 1 ? "feed" : "feeds"} from {s.own_feeds.people} {s.own_feeds.people === 1 ? "person" : "people"}
                {s.own_feeds.failing ? ` · ${s.own_feeds.failing} failing` : ""} · addresses are personal, so only totals are shown
              </span>
            </li>
          </ul>
          <p className="hint">Each candidate&apos;s boards and feeds are read every morning for them alone. A failing one shows the reason on their Alerts page.</p>
        </section>
      )}
    </div>
  );
}
