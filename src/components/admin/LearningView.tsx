import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { approveLearningAction, ignoreLearningAction, runReplayAction, setLearningRuleAction } from "@/app/admin/actions";
import baseline from "../../../evals/cv-replay/baseline.json";
import { FILE_NAMES, pct, QUEUE_FILTERS, SECTION_NAMES, SIGNAL_NAMES, replayDelta, type LearningRules, type LearningSummary, type QueueRow, type ReplayRun, type RuleRow } from "@/lib/admin-learning";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * /admin's Learning tab: labels 3 or more people produced, to approve as rules or ignore; the rules,
 * to turn off or on; how often the CV reader's draft was kept, by file type; and the totals.
 */
export function LearningView({ l, queue, rules, filter, here, replay = null }: { l: LearningSummary; queue: QueueRow[] | null; rules: LearningRules | null; filter: string; here: string; replay?: ReplayRun[] | null }) {
  return (
    <div className="space-y-4">
      <Queue rows={queue} filter={filter} here={here} />
      <Rules rules={rules} here={here} />
      <Replay runs={replay} here={here} />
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

const SHORT_TYPE: Record<string, string> = {
  cv_heading_unmatched: "Heading", cv_skill_added: "Skill added", cv_skill_removed: "Skill removed", external_job_company: "Missing company", draft_edited: "Rewritten draft",
};
const APPROVE: Record<string, string> = {
  cv_heading_unmatched: "Approve", cv_skill_added: "Add skill", cv_skill_removed: "Stop taking it", external_job_company: "Add company", draft_edited: "Mark seen",
};

/** Each label waiting, with what approving it needs: a section for a heading, a name for a skill, a board for a company. */
function Queue({ rows, filter, here }: { rows: QueueRow[] | null; filter: string; here: string }) {
  return (
    <section className="card space-y-3" aria-labelledby="queue-h">
      <h2 id="queue-h" className="text-base">To review</h2>
      <p className="hint text-sm">Labels 3 or more people produced. Approving makes a rule the CV reader uses from the next CV, with no deploy; it is logged in Recent changes and can be turned off below. Ignore typos, one-offs and anything that names a person.</p>
      <nav className="flex flex-wrap gap-2 text-sm" aria-label="Kinds of label">
        {QUEUE_FILTERS.map(([k, name]) => (
          <Link key={k || "all"} href={`/admin?tab=learning${k ? `&lt=${k}` : ""}`} className="chip" aria-current={k === filter ? "page" : undefined}>{name}</Link>
        ))}
      </nav>
      {rows === null ? <p className="hint">The queue could not be read.</p> : rows.length === 0 ? <p className="hint">Nothing waiting.</p> : (
        <ul className="divide-y divide-border">
          {rows.map((r) => {
            const id = `q-${r.type}-${r.label}`.replace(/[^a-z0-9-]/gi, "-");
            return (
              <li key={`${r.type} ${r.label}`} className="py-3">
                <form className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="back" value={here} />
                  <input type="hidden" name="type" value={r.type} />
                  <input type="hidden" name="label" value={r.label} />
                  <span className="tag">{SHORT_TYPE[r.type] ?? r.type}</span>
                  {r.type === "cv_skill_added" || r.type === "external_job_company" ? (
                    <>
                      <label htmlFor={`${id}-d`} className="sr-only">Name for {r.display}</label>
                      <input id={`${id}-d`} name="display" defaultValue={r.display} maxLength={80} className="input min-h-11 min-w-0 flex-1" />
                    </>
                  ) : <span className="min-w-0 flex-1 font-medium break-words">{r.display}</span>}
                  <span className="hint tabular-nums">{r.people} people{r.lastSeen ? ` · ${new Date(r.lastSeen).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : ""}{typeof r.meta.file_ext === "string" ? ` · ${FILE_NAMES[r.meta.file_ext] ?? r.meta.file_ext}` : ""}{typeof r.meta.host === "string" ? ` · ${r.meta.host}` : ""}</span>
                  {r.type === "cv_heading_unmatched" && (
                    <>
                      <label htmlFor={`${id}-s`} className="sr-only">Section {r.display} starts</label>
                      <select id={`${id}-s`} name="section" className="input min-h-11 w-auto!" defaultValue="skills">
                        {SECTION_NAMES.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
                      </select>
                    </>
                  )}
                  {r.type === "external_job_company" && (
                    <>
                      <label htmlFor={`${id}-b`} className="sr-only">Jobs link or provider:board for {r.display}</label>
                      <input id={`${id}-b`} name="board" placeholder="Jobs link, or greenhouse:acme" defaultValue={typeof r.meta.provider === "string" && typeof r.meta.board === "string" ? `${r.meta.provider}:${r.meta.board}` : ""} maxLength={300} className="input min-h-11 min-w-0 basis-60 flex-1" />
                    </>
                  )}
                  <SubmitButton formAction={approveLearningAction} className="btn btn-primary">{APPROVE[r.type] ?? "Approve"}</SubmitButton>
                  <SubmitButton formAction={ignoreLearningAction} className="btn">Ignore</SubmitButton>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Every rule made from the queue, with Turn off / Turn on, so a bad one is undone without a deploy. */
function Rules({ rules, here }: { rules: LearningRules | null; here: string }) {
  const all: (RuleRow & { kind: "heading" | "skill" })[] = rules ? [...rules.headings.map((r) => ({ ...r, kind: "heading" as const })), ...rules.skills.map((r) => ({ ...r, kind: "skill" as const }))] : [];
  const on = all.filter((r) => r.active).length;
  return (
    <details className="card">
      <summary className="cursor-pointer font-medium">Rules in use <span className="hint font-normal tabular-nums">{rules ? `${on} on${all.length > on ? `, ${all.length - on} off` : ""}` : "could not be read"}</span></summary>
      {all.length === 0 ? <p className="hint mt-2">None yet. Approving a label above makes one.</p> : (
        <ul className="mt-3 divide-y divide-border text-sm">
          {all.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className={`min-w-0 flex-1 ${r.active ? "" : "text-muted line-through"}`}>&ldquo;{r.label}&rdquo; <span className="hint">{r.detail}</span></span>
              <form>
                <input type="hidden" name="back" value={here} />
                <input type="hidden" name="kind" value={r.kind} />
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="on" value={r.active ? "0" : "1"} />
                <SubmitButton formAction={setLearningRuleAction} className="btn">{r.active ? "Turn off" : "Turn on"}</SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

const fmt = (v: number | null) => (v === null ? "–" : `${v.toFixed(1)}%`);
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** The CV reader read again each night with the rules in use: is it getting better? Totals only. */
function Replay({ runs, here }: { runs: ReplayRun[] | null; here: string }) {
  const [last, before] = runs ?? [];
  const delta = last ? replayDelta(last.overall, before?.overall ?? null) : null;
  return (
    <section className="card space-y-3" aria-labelledby="replay-h">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="replay-h" className="text-base">CV replay</h2>
        <form>
          <input type="hidden" name="back" value={here} />
          <SubmitButton formAction={runReplayAction} className="btn">Run replay now</SubmitButton>
        </form>
      </div>
      <p className="hint text-sm">Each night at 8:00 IST the CV reader, with the rules in use, reads again every stored CV and is compared with the profile its candidate first approved. Only these totals are kept. Invented CVs in CI score {(baseline.overall_score * 100).toFixed(1)}% at least.</p>
      {runs === null ? <p className="hint">The replay runs could not be read.</p> : !last ? <p className="hint">No run yet. The first is tonight, or run one now.</p> : (
        <>
          <p className="tabular-nums">
            <span className="text-2xl font-semibold">{fmt(last.overall)}</span>
            {delta && <span className="hint"> {delta} since the run before</span>}
          </p>
          <p className="hint tabular-nums">{last.cvs} {last.cvs === 1 ? "CV" : "CVs"} · {last.rules} {last.rules === 1 ? "rule" : "rules"} in use · {last.source === "manual_admin" ? "run by an admin" : "nightly"} {when(last.at)}</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums sm:grid-cols-5">
            {([["Name", last.name], ["Headline", last.headline], ["Dates", last.dates], ["Skills kept", last.kept], ["Skills found", last.found]] as const).map(([k, v]) => (
              <div key={k}><dt className="hint">{k}</dt><dd>{fmt(v)}</dd></div>
            ))}
          </dl>
          {last.byExt.length > 0 && (
            <p className="text-sm tabular-nums">{last.byExt.map(([ext, v]) => `${FILE_NAMES[ext] ?? ext}: ${fmt(v.overall)} of ${v.n}`).join(" · ")}</p>
          )}
          {runs.length > 1 && (
            <table className="w-full text-sm tabular-nums">
              <caption className="sr-only">Recent runs</caption>
              <thead><tr className="hint text-left"><th className="font-normal">Run</th><th className="font-normal">CVs</th><th className="font-normal">Rules</th><th className="font-normal">Overall</th></tr></thead>
              <tbody>
                {runs.slice(0, 7).map((r) => (
                  <tr key={r.at} className="border-t border-border"><td>{when(r.at)}</td><td>{r.cvs}</td><td>{r.rules}</td><td>{fmt(r.overall)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
