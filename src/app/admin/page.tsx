import Link from "next/link";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { AutoSubmitSelect } from "@/components/admin/AutoSubmit";
import { PanelShell } from "@/components/admin/PanelShell";
import { PeopleTable } from "@/components/admin/PeopleTable";
import { AiUse } from "@/components/admin/AiUse";
import { LearningView } from "@/components/admin/LearningView";
import { readLearning, readQueue, readQueueFilter, readReplayRuns, readRules } from "@/lib/admin-learning";
import { FunnelView } from "@/components/admin/FunnelView";
import { InvitesView } from "@/components/admin/InvitesView";
import { SourcesView } from "@/components/admin/SourcesView";
import { DescriptionHealth, readDescriptionHealth } from "@/components/admin/DescriptionHealth";
import { channelUrls, readSourceFilter, readSources } from "@/lib/admin-sources";
import { sourcesEnabled } from "@/lib/services/sources";
import { readInvites } from "@/lib/invites";
import { siteOrigin } from "@/lib/site-origin";
import { posthogAppUrl } from "@/lib/analytics";
import { readFunnel } from "@/lib/admin-funnel";
import { budgetLeft, readUsageSummary, usd } from "@/lib/admin-usage";
import { cvBuildLine, describeLog, runsUsed, type LogRow } from "@/lib/admin-log";
import { missingDbChanges } from "@/lib/admin-health";
import { engineOptions } from "@/lib/admin-engine";
import { MAX_CV, MAX_RUNS } from "@/lib/admin-credits";
import {
  ACTIVITY, EXP_BANDS, filterChips, KINDS, hasFilter, NONE, pageCount, pageList, PER_PAGES, rangeText, readView, SORTS, viewHref, type View,
} from "@/lib/admin-people";
import { hostedEngineName, hostedKeysSet, HOSTED_KEY_ENV, readEngine } from "@/lib/ai/hosted";
import { requireAdmin, purgeDue } from "@/lib/services/admin-auth";
import { daysLeft, type BinRow } from "@/lib/services/admin-bin";
import { expLabel, listPeople, peopleFacets, personDetail, PROVIDER, toRow, when, type PersonDetail } from "@/lib/services/admin-people";
import { hostedLimits } from "@/lib/services/hunt";
import { InsidersView, readFriends, readInsiders } from "@/components/admin/InsidersView";
import { splitBank, SUGGEST_AT, type BankRow } from "@/lib/services/role-bank";
import {
  approveTitleAction, binAction, emptyBinAction, giveAction, giveCvAction, otherAmountAction, pauseAction, purgeAction, rejectTitleAction,
  renameFolderAction, restoreAction, resumeAction, setBatchAction, setTestAction, switchEngineAction, takeAction, takeCvAction, testEngineAction,
} from "./actions";

export const metadata = { title: "Admin · Job Hunter" };

type Summary = { accounts: number; with_credits: number; calls_today: number; calls_month: number; paused: boolean; binned?: number; tests?: number };
const TABS = { users: "Users", invites: "Invites", insiders: "Insiders", funnel: "Funnel", sources: "Sources", ai: "AI use", learning: "Learning", log: "Recent changes", titles: "Role titles", bin: "Bin" } as const;
type Tab = keyof typeof TABS;
const whenTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const sp = await searchParams;
  const me = await requireAdmin();
  const { supabase } = me;
  const tab: Tab = typeof sp.tab === "string" && sp.tab in TABS ? (sp.tab as Tab) : "users";
  const view = readView(sp);
  const openId = tab === "users" && isId(sp.user) ? sp.user : null;
  const sFilter = readSourceFilter(sp.sf);
  const sQuery = typeof sp.sq === "string" ? sp.sq.slice(0, 100) : "";
  const lFilter = readQueueFilter(sp.lt);
  const here = tab === "users" ? viewHref(view, openId ? { user: openId } : {})
    : tab === "sources" ? `/admin?tab=sources${sFilter === "all" ? "" : `&sf=${sFilter}`}${sQuery ? `&sq=${encodeURIComponent(sQuery)}` : ""}`
    : tab === "learning" ? `/admin?tab=learning${lFilter ? `&lt=${lFilter}` : ""}`
    : `/admin?tab=${tab}`;

  // Accounts whose 30 days in the bin are up are deleted first, so everything below is current.
  const firstBin = await supabase.rpc("admin_list_bin");
  const purged = firstBin.error ? { done: 0, failed: 0 } : await purgeDue(me, (firstBin.data ?? []) as BinRow[]);
  const usageCall = supabase.rpc("admin_ai_usage");
  const fBatch = typeof sp.batch === "string" ? sp.batch.slice(0, 40) : "";
  const fSource = typeof sp.source === "string" ? sp.source.slice(0, 60) : "";
  // The funnel counts real accounts only, unless asked to include test accounts (?kind=all).
  const fWithTests = sp.kind === "all";
  const funnelCall = tab === "funnel" ? supabase.rpc("admin_funnel", { p_filter: { batch: fBatch || null, source: fSource || null, kind: fWithTests ? null : "real" } }) : null;
  const [{ data: summary, error: summaryError }, { data: logRows, error: logError }, { data: bankRows, error: bankError }, { data: binRows, error: binError }, { data: engineRow, error: engineError }, people, facets, person] = await Promise.all([
    supabase.rpc("admin_summary"),
    supabase.rpc("admin_list_log", { p_limit: tab === "log" ? 200 : 1 }),
    supabase.rpc("admin_list_role_titles"),
    supabase.rpc("admin_list_bin"),
    supabase.rpc("hosted_engine"),
    tab === "users" ? listPeople(supabase, view) : Promise.resolve({ error: null, total: 0, rows: [] }),
    tab === "users" || tab === "funnel" ? peopleFacets(supabase) : Promise.resolve({ batches: [], sources: [], locations: [], roles: [] }),
    openId ? personDetail(supabase, openId).catch(() => null) : Promise.resolve(null),
  ]);
  const { data: usageRaw, error: usageError } = await usageCall;
  const funnelRes = funnelCall ? await funnelCall : null;
  const invitesRes = tab === "invites" ? await supabase.rpc("admin_list_invites") : null;
  const [insidersRes, friendsRes] = tab === "insiders"
    ? await Promise.all([supabase.rpc("admin_list_insiders"), supabase.rpc("admin_list_referrals")]) : [null, null];
  const [sourcesRes, healthRes] = tab === "sources"
    ? await Promise.all([supabase.rpc("admin_sources", { p_channels: channelUrls() }), supabase.rpc("admin_catalog_description_health")])
    : [null, null];
  const [learningRes, queueRes, rulesRes, replayRes] = tab === "learning"
    ? await Promise.all([supabase.rpc("admin_learning_summary", { p_days: 90 }), supabase.rpc("admin_learning_queue", { p_type: lFilter || null }), supabase.rpc("admin_list_learning_rules"), supabase.rpc("admin_cv_replay_runs", { p_limit: 14 })])
    : [null, null, null, null];
  const s = (summary ?? { accounts: 0, with_credits: 0, calls_today: 0, calls_month: 0, paused: false }) as Summary;
  const log = (logRows ?? []) as LogRow[];
  const bank = splitBank((bankRows ?? []) as BankRow[]);
  const bin = (binRows ?? []) as BinRow[];
  const missing = missingDbChanges({
    accounts: { error: null, first: (people.rows[0] ?? null) as Record<string, unknown> | null },
    summary: { error: summaryError, data: summary },
    log: { error: logError },
    bank: { error: bankError },
    bin: { error: binError },
    engine: { error: engineError },
    people: { error: people.error },
    usage: { error: usageError },
    funnel: { error: funnelRes?.error ?? null },
    invites: { error: invitesRes?.error ?? null },
    sources: { error: sourcesRes?.error ?? null },
    learning: { error: learningRes?.error ?? null },
    learningRules: { error: queueRes?.error ?? rulesRes?.error ?? null },
    replay: { error: replayRes?.error ?? null },
  });
  if (missing.length) console.error("admin: database is behind the code", { missing });
  const engine = readEngine(engineRow);
  const keys = hostedKeysSet();
  const options = engineOptions(keys);
  const count = { users: s.accounts, invites: null, insiders: null, funnel: null, sources: null, ai: null, learning: null, log: null, titles: bank.pending.length, bin: bin.length };
  const usage = usageError ? null : readUsageSummary(usageRaw);
  const left = usage ? budgetLeft(usage.budget) : null;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1>Admin</h1>
          <p className="hint mt-1 tabular-nums">
            {s.accounts.toLocaleString("en-IN")} accounts{s.tests ? ` (${s.tests.toLocaleString("en-IN")} test)` : ""} · {s.with_credits} with beta credits · Job Hunter&apos;s AI today {s.calls_today} of 100 calls, this month {s.calls_month} of 1,500
            {usage && left && <> · <Link href="/admin?tab=ai" className="link">about {left.over ? `${usd(usage.budget.spent - usage.budget.amount)} over` : `${usd(left.left)} left`} of {usd(usage.budget.amount)}</Link></>}
          </p>
        </div>
        <div className={`card flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 ${s.paused ? "notice notice-warn" : ""}`}>
          <p className="text-sm">
            <span className="font-medium">{s.paused ? "Job Hunter's AI is paused" : "Job Hunter's AI is on"}</span>
            {engine && <span className="hint"> · {hostedEngineName(engine)}{keys[engine.provider] ? "" : ", key not set"}</span>}
          </p>
          <form>
            <input type="hidden" name="back" value={here} />
            {s.paused
              ? <SubmitButton formAction={resumeAction} className="btn btn-primary min-h-10">Turn it back on</SubmitButton>
              : <SubmitButton formAction={pauseAction} className="btn min-h-10">Pause it</SubmitButton>}
          </form>
          {engine && (
            <details className="basis-full text-sm">
              <summary className="link cursor-pointer w-fit">Change AI…</summary>
              <div className="mt-2 max-w-md space-y-1">
                <p className="font-medium">Before you try another provider</p>
                <ol className="list-decimal pl-5 space-y-1">
                  <li>Set a spending limit in that provider&apos;s console.</li>
                  <li>On OpenRouter, also turn off &ldquo;allow providers that train on data&rdquo;. The privacy notice promises it.</li>
                  <li>Add its key in Vercel ({Object.values(HOSTED_KEY_ENV).filter((k) => k !== HOSTED_KEY_ENV.gemini).join(", ")}) and redeploy.</li>
                  <li>Come back here: press Test first, then Switch.</li>
                </ol>
              </div>
              <form className="mt-2 grid max-w-md gap-2">
                <input type="hidden" name="back" value={here} />
                <label htmlFor="engine" className="hint">Provider and model</label>
                <select id="engine" name="engine" defaultValue={`${engine.provider} ${options.some((o) => o.provider === engine.provider && o.model === engine.model) ? engine.model : options.find((o) => o.provider === engine.provider)?.model}`} className="input min-h-11">
                  {options.map((o) => <option key={o.value} value={o.value} disabled={!o.keySet}>{o.label}</option>)}
                </select>
                <label htmlFor="openrouter_model" className="hint">Another OpenRouter model (optional, used only with OpenRouter)</label>
                <input id="openrouter_model" name="openrouter_model" maxLength={120} placeholder="For example google/gemini-3.5-flash-lite"
                  defaultValue={engine.provider === "openrouter" ? engine.model : ""} className="input min-h-11" spellCheck={false} autoComplete="off" />
                <span className="flex flex-wrap gap-2">
                  <SubmitButton formAction={testEngineAction} className="btn">Test</SubmitButton>
                  <SubmitButton formAction={switchEngineAction} className="btn btn-primary">Switch</SubmitButton>
                </span>
                <p className="hint">
                  Test drafts one made-up application on that model and checks it, for one paid call. Switch moves everyone at once; anyone who
                  has not agreed to that company is asked before their next draft. Pausing stops every new run on Job Hunter&apos;s AI; people&apos;s own keys and AI apps keep working.
                </p>
              </form>
            </details>
          )}
        </div>
      </div>

      <Flash ok={sp.ok} err={sp.err} />
      {missing.length > 0 && (
        <div className="notice notice-warn space-y-1" role="alert">
          <p className="font-medium">The database is missing a change this page needs.</p>
          <p>Not shown correctly: {missing.join("; ")}. Run the newest migrations on production in the Supabase SQL editor, then reload this page.</p>
        </div>
      )}
      {purged.done > 0 && <p className="notice notice-ok" role="status">Deleted {purged.done} binned {purged.done === 1 ? "account" : "accounts"} whose 30 days were up.</p>}
      {purged.failed > 0 && <p className="notice notice-warn" role="alert">Could not finish deleting {purged.failed} binned {purged.failed === 1 ? "account" : "accounts"}. They stay in the bin and are tried again next time you open this page.</p>}

      <nav className="tabs" aria-label="Admin sections">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link key={t} href={t === "users" ? "/admin" : `/admin?tab=${t}`} aria-current={t === tab ? "page" : undefined}>
            {TABS[t]}{count[t] !== null && <span className="hint font-normal tabular-nums"> {count[t]}</span>}
          </Link>
        ))}
      </nav>

      {tab === "users" && <Users view={view} people={people} facets={facets} openId={openId} here={here} done={typeof sp.ok === "string" ? sp.ok : ""} />}
      {tab === "users" && openId && <Panel person={person} view={view} here={here} self={openId === me.user.id} folders={facets.batches.map((b) => b.value)} />}
      {tab === "insiders" && (insidersRes && !insidersRes.error && friendsRes && !friendsRes.error
        ? <InsidersView insiders={readInsiders(insidersRes.data)} friends={readFriends(friendsRes.data)} />
        : <p className="card">Insiders and friend invites could not be read. If this is new, run migration 20270106100000_referrals_insiders.sql on production.</p>)}
      {tab === "invites" && (invitesRes && !invitesRes.error
        ? <InvitesView {...readInvites(invitesRes.data)} origin={await siteOrigin()} canEmail={!!process.env.RESEND_API_KEY} />
        : <p className="card">Invites could not be read.</p>)}
      {tab === "sources" && (sourcesRes && !sourcesRes.error
        ? <>
          <SourcesView s={readSources(sourcesRes.data)} filter={sFilter} q={sQuery} here={here} enabled={sourcesEnabled()} />
          {healthRes && !healthRes.error ? <DescriptionHealth rows={readDescriptionHealth(healthRes.data)} /> : <p className="card">Description health could not be read.</p>}
        </>
        : <p className="card">Sources could not be read.</p>)}
      {tab === "log" && <Log log={log} />}
      {tab === "titles" && <Titles bank={bank} />}
      {tab === "bin" && <Bin bin={bin} />}
      {tab === "funnel" && (funnelRes && !funnelRes.error ? <FunnelView f={readFunnel(funnelRes.data)} batch={fBatch} source={fSource} batches={facets.batches} sources={facets.sources} withTests={fWithTests} tests={s.tests ?? 0} posthog={posthogAppUrl()} /> : <p className="card">The funnel could not be read.</p>)}
      {tab === "learning" && (learningRes && !learningRes.error ? <LearningView l={readLearning(learningRes.data)} queue={queueRes && !queueRes.error ? readQueue(queueRes.data) : null} rules={rulesRes && !rulesRes.error ? readRules(rulesRes.data) : null} filter={lFilter} here={here} replay={replayRes && !replayRes.error ? readReplayRuns(replayRes.data) : null} /> : <p className="card">Learning could not be read.</p>)}
      {tab === "ai" && (usage ? <AiUse u={usage} current={engine ? `${engine.provider} ${engine.model}` : null} /> : <p className="card">AI use could not be read.</p>)}
    </section>
  );
}

function Users({ view, people, facets, openId, here, done }: {
  done: string; view: View; people: Awaited<ReturnType<typeof listPeople>>; facets: Awaited<ReturnType<typeof peopleFacets>>; openId: string | null; here: string;
}) {
  const f = view.filter;
  const chips = filterChips(view, facets);
  const pages = pageCount(view.per, people.total);
  const page = Math.min(view.page, pages);
  const rows = people.rows.map((p) => toRow(p, view, openId));
  const keep = (k: "sort" | "per") => (k === "sort" ? view.sort !== "joined" && <input type="hidden" name="sort" value={view.sort} /> : view.per !== 50 && <input type="hidden" name="per" value={view.per} />);
  const folderHref = (b: string | undefined) => viewHref({ ...view, filter: { ...f, batch: b }, page: 1 });
  return (
    <div className="space-y-3">
      <nav aria-label="Folders" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="hint">Folders:</span>
        <Link href={folderHref(undefined)} aria-current={!f.batch ? "true" : undefined} className={`chip ${!f.batch ? "chip-set" : ""}`}>All</Link>
        <Link href={folderHref(NONE)} aria-current={f.batch === NONE ? "true" : undefined} className={`chip ${f.batch === NONE ? "chip-set" : ""}`}>No folder</Link>
        {facets.batches.map((b) => (
          <Link key={b.value} href={folderHref(b.value)} aria-current={f.batch === b.value ? "true" : undefined} className={`chip ${f.batch === b.value ? "chip-set" : ""}`}>
            {b.value} <span className="tabular-nums hint">{b.n}</span>
          </Link>
        ))}
        <details className="basis-full">
          <summary className="link cursor-pointer w-fit">New, rename or delete folders…</summary>
          <div className="mt-2 max-w-2xl space-y-2">
            <p className="hint">To make a folder, tick people, choose Move to folder and type a new name. A folder exists while someone is in it. Only admins see folders.</p>
            {facets.batches.length === 0 ? <p className="hint">No folders yet.</p> : (
              <ul className="space-y-2">
                {facets.batches.map((b) => (
                  <li key={b.value} className="flex flex-wrap items-center gap-2">
                    <form className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <input type="hidden" name="back" value={here} />
                      <input type="hidden" name="from" value={b.value} />
                      <input type="hidden" name="expect" value={b.n} />
                      <label htmlFor={`fd-${b.value}`} className="sr-only">New name for folder {b.value}</label>
                      <input id={`fd-${b.value}`} name="to" defaultValue={b.value} maxLength={40} className="input min-h-10 min-w-0 flex-1" />
                      <span className="hint tabular-nums">{b.n} {b.n === 1 ? "person" : "people"}</span>
                      <SubmitButton formAction={renameFolderAction} className="btn">Rename</SubmitButton>
                    </form>
                    <form>
                      <input type="hidden" name="back" value={here} />
                      <input type="hidden" name="from" value={b.value} />
                      <input type="hidden" name="expect" value={b.n} />
                      <input type="hidden" name="delete" value="1" />
                      <SubmitButton formAction={renameFolderAction} className="btn">Delete {b.value}</SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <p className="hint">Deleting a folder moves its people to No folder. Nobody is removed.</p>
          </div>
        </details>
      </nav>
      <form className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap" role="search" aria-label="Filter people">
        {keep("sort")}{keep("per")}
        {f.batch && <input type="hidden" name="batch" value={f.batch} />}
        <span className="col-span-2 grid gap-1 sm:min-w-48 sm:flex-1">
          <label htmlFor="f-q" className="hint">Search</label>
          <input id="f-q" name="q" defaultValue={f.q ?? ""} placeholder="Name or email" className="input min-h-10" />
        </span>
        <Facet id="source" label="Join link" value={f.source} none="No join link" options={facets.sources.map((b) => [b.value, `${b.value} (${b.n})`])} />
        <Facet id="loc" label="Location" value={f.loc} none="Not given" options={facets.locations.map((b) => [b.value, `${b.label ?? b.value} (${b.n})`])} />
        <Facet id="exp" label="Experience" value={f.exp} options={Object.entries(EXP_BANDS)} />
        <Facet id="role" label="Target role" value={f.role} none="Not given" options={facets.roles.map((b) => [b.value, `${b.label ?? b.value} (${b.n})`])} />
        <Facet id="act" label="Activity" value={f.act} options={Object.entries(ACTIVITY)} />
        <Facet id="kind" label="Accounts" value={f.kind} options={Object.entries(KINDS)} />
        <button className="btn min-h-10 justify-self-start">Apply</button>
      </form>
      {chips.length > 0 && (
        <ul className="flex flex-wrap items-center gap-2" aria-label="Active filters">
          {chips.map((c) => (
            <li key={c.label}><Link href={c.href} className="chip chip-set" aria-label={`Remove filter ${c.label}`}>{c.label} <span aria-hidden="true">✕</span></Link></li>
          ))}
          <li><Link href={viewHref({ ...view, filter: {}, page: 1 })} className="btn-link text-sm">Reset filters</Link></li>
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p className="tabular-nums" aria-live="polite">{rangeText(page, view.per, people.total)}{hasFilter(f) ? " matching" : ""}</p>
        <nav aria-label="Sort" className="flex flex-wrap items-center gap-1">
          <span className="hint">Sort:</span>
          {(Object.keys(SORTS) as (keyof typeof SORTS)[]).map((k) => (
            <Link key={k} href={viewHref({ ...view, sort: k, page: 1 })} aria-current={k === view.sort ? "true" : undefined} className={`btn-link ${k === view.sort ? "underline" : ""}`}>{SORTS[k]}</Link>
          ))}
        </nav>
        <nav aria-label="People per page" className="ml-auto flex items-center gap-1">
          <span className="hint">Show</span>
          {PER_PAGES.map((n) => (
            <Link key={n} href={viewHref({ ...view, per: n, page: 1 })} aria-current={n === view.per ? "true" : undefined} className={`btn-link tabular-nums ${n === view.per ? "underline" : ""}`}>{n}</Link>
          ))}
        </nav>
      </div>

      {rows.length === 0 ? (
        <p className="card">{hasFilter(f) ? "No one matches these filters." : "No accounts yet."}</p>
      ) : (
        <PeopleTable key={`${viewHref(view)}|${done}`} rows={rows} total={people.total} back={here} batches={facets.batches.map((b) => b.value)} />
      )}

      {pages > 1 && (
        <nav aria-label="Pages" className="flex flex-wrap items-center gap-1 text-sm">
          {page > 1 && <Link href={viewHref({ ...view, page: page - 1 })} className="btn min-h-10">← Previous</Link>}
          {pageList(page, pages).map((p, i) => p === null
            ? <span key={`gap-${i}`} className="px-1 hint">…</span>
            : <Link key={p} href={viewHref({ ...view, page: p })} aria-current={p === page ? "page" : undefined} className={`btn min-h-10 tabular-nums ${p === page ? "btn-primary" : ""}`}>{p}</Link>)}
          {page < pages && <Link href={viewHref({ ...view, page: page + 1 })} className="btn min-h-10">Next →</Link>}
        </nav>
      )}
      <p className="hint">Location, experience and target role come from each person&apos;s approved profile and preferences, as they wrote them. Nothing is guessed.</p>
    </div>
  );
}

function Facet({ id, label, value, options, none }: { id: string; label: string; value: string | undefined; options: [string, string][]; none?: string }) {
  return (
    <span className="grid gap-1">
      <label htmlFor={`f-${id}`} className="hint">{label}</label>
      <AutoSubmitSelect id={`f-${id}`} name={id} defaultValue={value ?? ""} className="select min-h-10 w-full sm:max-w-48">
        <option value="">All</option>
        {none && <option value={NONE}>{none}</option>}
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </AutoSubmitSelect>
    </span>
  );
}

function Panel({ person: p, view, here, self, folders }: { person: PersonDetail | null; view: View; here: string; self: boolean; folders: string[] }) {
  const close = viewHref(view);
  if (!p) {
    return (
      <PanelShell title="Not found" closeHref={close}>
        <p className="hint">That account is not in the list: it may be in the bin or deleted.</p>
      </PanelShell>
    );
  }
  const who = p.name ?? p.email ?? "this person";
  const limits = hostedLimits(p.bonus);
  const cv = cvBuildLine(p.cv_used, p.cv_bonus);
  const hidden = (<><input type="hidden" name="user" value={p.user_id} /><input type="hidden" name="who" value={who} /><input type="hidden" name="back" value={here} /></>);
  const rowsOf = (items: [string, React.ReactNode][]) => (
    <dl className="grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-1 text-sm">
      {items.map(([k, v]) => <div key={k} className="contents"><dt className="hint">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
    </dl>
  );
  return (
    <PanelShell title={who} closeHref={close}>
      <div className="space-y-5">
        {rowsOf([
          ["Email", <span key="e" className="break-all">{p.email ?? "—"}</span>],
          ["Signs in with", PROVIDER[p.provider ?? ""] ?? p.provider ?? "Unknown"],
          ["Joined", when(p.created_at)],
          ["Last signed in", p.last_sign_in_at ? when(p.last_sign_in_at) : "Never"],
          ["Join link", p.join_source ?? "—"],
          ["Folder", p.batch ?? "—"],
          ["Account", p.is_test ? "Test account" : "Real"],
        ])}

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Profile</h3>
          {rowsOf([
            ["Approved profile", p.approved ? "Yes" : "Not yet"],
            ["Location", p.location ?? "—"],
            ["Experience", p.years === null ? "—" : `${p.years} ${p.years === 1 ? "year" : "years"} (${expLabel(p.years)})`],
            ["Target role", p.role ?? "—"],
          ])}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Use</h3>
          {rowsOf([
            ["Prepare runs", <span key="r" className="tabular-nums">{runsUsed(p.runs_used)} of {limits.runs} this month{p.bonus > 0 ? ` (5 + ${p.bonus} extra)` : ""}</span>],
            ["Free CV builds", <span key="c" className="tabular-nums">{cv.text}{cv.bonus > 0 ? ` (1 + ${cv.bonus} extra)` : ""}</span>],
            ["Jobs tracked", <span key="t" className="tabular-nums">{p.tracked}</span>],
            ["Prepared", <span key="p" className="tabular-nums">{p.prepared}</span>],
            ["Applied", <span key="a" className="tabular-nums">{p.applied}</span>],
          ])}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Credits</h3>
          <form className="flex flex-wrap gap-2">
            {hidden}
            <SubmitButton formAction={giveAction} className="btn btn-primary">+5 runs</SubmitButton>
            {p.bonus > 0 && <SubmitButton formAction={takeAction} className="btn">−5 runs</SubmitButton>}
            <SubmitButton formAction={giveCvAction} className="btn">+1 CV build</SubmitButton>
            {cv.bonus > 0 && <SubmitButton formAction={takeCvAction} className="btn">−1 CV build</SubmitButton>}
          </form>
          <details className="text-sm">
            <summary className="link cursor-pointer w-fit">Other amount…</summary>
            <form className="mt-2 flex flex-wrap items-end gap-2">
              {hidden}
              <span className="grid gap-1">
                <label htmlFor="p-runs" className="hint">Runs</label>
                <input id="p-runs" name="runs" type="number" inputMode="numeric" step={1} min={-MAX_RUNS} max={MAX_RUNS} defaultValue={0} className="input min-h-11 w-24" />
              </span>
              <span className="grid gap-1">
                <label htmlFor="p-cv" className="hint">CV builds</label>
                <input id="p-cv" name="cv" type="number" inputMode="numeric" step={1} min={-MAX_CV} max={MAX_CV} defaultValue={0} className="input min-h-11 w-24" />
              </span>
              <span className="grid min-w-0 flex-1 basis-full gap-1">
                <label htmlFor="p-note" className="hint">Note (optional)</label>
                <input id="p-note" name="note" maxLength={200} placeholder="WhatsApp group A" className="input min-h-11" />
              </span>
              <SubmitButton formAction={otherAmountAction} className="btn btn-primary">Apply</SubmitButton>
            </form>
            <p className="hint mt-1">A minus number takes back. A person holds 0 to {MAX_RUNS} extra runs a month and 0 to {MAX_CV} extra CV builds.</p>
          </details>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Folder</h3>
          <form className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="back" value={here} />
            <input type="hidden" name="scope" value="ids" />
            <input type="hidden" name="ids" value={p.user_id} />
            <input type="hidden" name="expect" value="1" />
            <label htmlFor="p-batch" className="sr-only">Folder for {who}</label>
            <input id="p-batch" name="batch" list="p-folders" defaultValue={p.batch ?? ""} maxLength={40} placeholder="Wave 1" className="input min-h-11 min-w-0 flex-1" />
            <datalist id="p-folders">{folders.map((b) => <option key={b} value={b} />)}</datalist>
            <SubmitButton formAction={setBatchAction} className="btn">Move</SubmitButton>
          </form>
          <p className="hint">Pick a folder or type a new name. Only admins see folders. Leave it empty to take them out.</p>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Test account</h3>
          <form className="flex flex-wrap items-center gap-2">
            {hidden}
            <input type="hidden" name="test" value={p.is_test ? "0" : "1"} />
            <SubmitButton formAction={setTestAction} className="btn">{p.is_test ? "Mark as a real account" : "Mark as a test account"}</SubmitButton>
          </form>
          <p className="hint">Test accounts are left out of the funnel, and their visits are tagged in PostHog so its reports can leave them out too. Nothing changes for the account itself.</p>
        </section>

        {!self && (
          <details className="text-sm">
            <summary className="link cursor-pointer w-fit">Remove…</summary>
            <form className="mt-2 flex flex-wrap items-center gap-2">
              {hidden}
              <label htmlFor="p-reason" className="sr-only">Reason for {who}</label>
              <input id="p-reason" name="reason" maxLength={200} placeholder="Reason, for example spam (optional)" className="input min-h-11 min-w-0 flex-1" />
              <SubmitButton formAction={binAction} className="btn btn-danger">Move to bin</SubmitButton>
            </form>
            <p className="hint mt-1">They cannot sign in from then on. You can restore them for 30 days; after that the account is deleted.</p>
          </details>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Changes for {p.name ?? "this person"}</h3>
          {p.history.length === 0 ? <p className="hint">None yet.</p> : (
            <ul className="space-y-1 text-sm">
              {p.history.map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  <span className="hint tabular-nums">{whenTime(h.at)}</span>{" "}
                  {describeLog({ ...h, target_email: p.email, target_name: p.name })}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </PanelShell>
  );
}

function Log({ log }: { log: LogRow[] }) {
  return (
    <div className="card">
      {log.length === 0 ? <p className="hint">Nothing changed yet.</p> : (
        <ul className="space-y-1 text-sm">
          {log.map((r, i) => (
            <li key={`${r.at}-${i}`} className="flex flex-wrap gap-x-2">
              <span className="hint tabular-nums">{whenTime(r.at)}</span>
              <span className="break-words">{describeLog(r)}</span>
              {r.admin_email && <span className="hint break-all">by {r.admin_email}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="hint mt-3">The latest 200 changes. A bulk change is one line here; each person&apos;s own changes are in their panel.</p>
    </div>
  );
}

function Titles({ bank }: { bank: ReturnType<typeof splitBank> }) {
  return (
    <div className="card max-w-3xl">
      <p className="hint">Titles candidates use that are not on the role list, with how many used each. Who used them is not kept. Approve one, under a better name if needed, to offer it to everyone; reject typos, jokes and anything that names a person.</p>
      {bank.pending.length === 0 ? <p className="hint mt-2">Nothing waiting.</p> : (
        <ul className="mt-3 space-y-3">
          {bank.pending.slice(0, 50).map((r) => (
            <li key={r.key}>
              <form className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="key" value={r.key} />
                <label htmlFor={`t-${r.key}`} className="sr-only">Title for {r.title}</label>
                <input id={`t-${r.key}`} name="title" defaultValue={r.title} maxLength={80} className="input min-h-11 min-w-0 flex-1" />
                <span className={`tag ${r.uses >= SUGGEST_AT ? "tag-ok" : ""}`}>{r.uses} {r.uses === 1 ? "candidate" : "candidates"}</span>
                <SubmitButton formAction={approveTitleAction} className="btn btn-primary">Approve</SubmitButton>
                <SubmitButton formAction={rejectTitleAction} className="btn">Reject</SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      )}
      {bank.pending.length > 50 && <p className="hint mt-2">Showing the 50 most used.</p>}
      {bank.approved.length > 0 && (
        <div className="mt-4 space-y-2">
          <h3 className="text-sm font-medium">On everyone&apos;s list ({bank.approved.length})</h3>
          <ul className="flex flex-wrap gap-2 text-sm">
            {bank.approved.map((r) => (
              <li key={r.key}>
                <form className="flex items-center gap-1 rounded-md border border-border pl-2">
                  <input type="hidden" name="key" value={r.key} />
                  <span>{r.approved_title}</span>
                  <SubmitButton formAction={rejectTitleAction} className="btn">Remove</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Bin({ bin }: { bin: BinRow[] }) {
  return (
    <div className="card max-w-3xl">
      <p className="hint">People in the bin cannot sign in, and nothing of theirs can change. Each is deleted 30 days after it was binned. Restore gives everything back. Deleting removes their account, profile and CV files for good.</p>
      {bin.length === 0 ? <p className="hint mt-2">The bin is empty.</p> : (
        <>
          <ul className="mt-3 space-y-3">
            {bin.map((r) => {
              const who = r.name ?? r.email ?? "this person";
              const left = daysLeft(r.purge_after);
              return (
                <li key={r.user_id} className="rounded-md border border-border p-3 space-y-2">
                  <div className="space-y-0.5">
                    <p className="font-medium break-words">{r.name ?? r.email ?? "No email"}</p>
                    {r.name && <p className="text-sm break-all">{r.email}</p>}
                    <p className="hint">
                      {r.reason ? `"${r.reason}" · ` : ""}binned {when(r.binned_at)}{r.binned_by_email ? ` by ${r.binned_by_email}` : ""} · {r.purging_at ? "deletion started, not finished" : left === 0 ? "deleted next time this page opens" : `deleted in ${left} ${left === 1 ? "day" : "days"}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    {!r.purging_at && (
                      <form>
                        <input type="hidden" name="user" value={r.user_id} />
                        <input type="hidden" name="who" value={who} />
                        <SubmitButton formAction={restoreAction} className="btn">Restore</SubmitButton>
                      </form>
                    )}
                    <details>
                      <summary className="btn cursor-pointer">Delete now…</summary>
                      <form className="mt-2 grid gap-2">
                        <input type="hidden" name="user" value={r.user_id} />
                        <label htmlFor={`c-${r.user_id}`} className="hint">Type {r.email ?? "their email"} to delete this account, its profile and CV files for good. This cannot be undone.</label>
                        <input id={`c-${r.user_id}`} name="confirm" type="email" autoComplete="off" required className="input min-h-11" />
                        <SubmitButton formAction={purgeAction} className="btn btn-danger justify-self-start">Delete for good</SubmitButton>
                      </form>
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
          <form className="mt-4 grid gap-2 border-t border-border pt-3">
            <label htmlFor="empty-bin" className="hint">To delete everyone in the bin for good, type <strong>empty bin</strong>. This cannot be undone.</label>
            <span className="flex flex-wrap gap-2">
              <input id="empty-bin" name="confirm" autoComplete="off" required className="input min-h-11 min-w-0 flex-1" />
              <SubmitButton formAction={emptyBinAction} className="btn btn-danger">Empty bin</SubmitButton>
            </span>
          </form>
        </>
      )}
    </div>
  );
}
