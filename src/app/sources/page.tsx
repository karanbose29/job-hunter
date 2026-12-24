import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { CompanyRadar, GoogleAlertBuilder } from "@/components/AlertChannels";
import { Flash } from "@/components/Flash";
import { InstallApp } from "@/components/InstallApp";
import { MatchLine } from "@/components/MatchLine";
import { Pager } from "@/components/Pager";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { sourceLabel } from "@/lib/sources/boards";
import { ALERT_SECTION, CHANNELS, channelByUrl } from "@/lib/sources/channels";
import { listFound, listSources, refreshMatches, sourcesEnabled, type FeedFilter, type FoundJob, type JobSource } from "@/lib/services/sources";
import { hasRoles, rolePhrases, rolesFor } from "@/lib/fit/match";
import { deliverForMe, deliveryDue, fillCatalogIfStale, lastDelivery } from "@/lib/services/catalog";
import { anonClient } from "@/lib/supabase/anon";
import { getApprovedProfile } from "@/lib/services/profile";
import { scoreJobFit } from "@/lib/fit/score";
import { FitDetails, fitTone } from "@/components/FitDetails";
import { CloseFilters } from "@/components/CloseFilters";
import { FilterChip, SortChip } from "@/components/FilterChip";
import { SORTS, homeCurrency, postingText, readSort } from "@/lib/fit/order";
import { NEW_WITHIN, WORK_MODES, locationOptions, profilePlaces, readQuickFilters } from "@/lib/sources/job-filters";
import { addSourceAction, checkSourceAction, dismissAction, followChannelAction, removeSourceAction, saveFoundAction } from "./actions";
import { TutorialButton } from "@/components/TutorialButton";

export const metadata = { title: "Jobs · Job Hunter" };
// Reading companies not read for a day (up to 20 s) runs after the page is sent, within this limit.
export const maxDuration = 60;

const SHOW: { key: NonNullable<FeedFilter["show"]>; label: string }[] = [
  { key: "open", label: "Open" }, { key: "saved", label: "Saved" }, { key: "dismissed", label: "Hidden" }, { key: "gone", label: "No longer listed" },
];
const date = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const WORKPLACE = { remote: "Remote", hybrid: "Hybrid", onsite: "On site" } as const;
const MATCHES: { key: NonNullable<FeedFilter["match"]> | ""; label: string }[] = [
  { key: "", label: "All" }, { key: "fits", label: "Matches or partly" }, { key: "meets", label: "Matches your preferences" },
  { key: "partly", label: "Partly matches" }, { key: "misses", label: "Outside your preferences" },
];

export default async function SourcesPage({ searchParams }: PageProps<"/sources">) {
  if (!sourcesEnabled()) notFound();
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const c = { supabase, userId: user.id };
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const show = (SHOW.find((s) => s.key === one("show"))?.key ?? "open") as NonNullable<FeedFilter["show"]>;
  const match = MATCHES.find((m) => m.key && m.key === one("match"))?.key || undefined;
  const sort = readSort(one("sort"));
  // Jobs for you and matching are conveniences: if they cannot run (for example during account
  // deletion), the list still shows.
  const log = (what: string) => (e: unknown) => console.error(`[${what}]`, e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");
  const listPage = () => listFound(c, filter, one("page"), one("page_dir") === "newer" ? "newer" : "older");
  // Everything independent in one round trip to the database.
  const [profile, last, sources, companies, openJobs] = await Promise.all([
    getApprovedProfile(c),
    lastDelivery(c).catch((e) => { log("jobs for you")(e); return null; }),
    listSources(c),
    // The names fill the Company filter; there are a few dozen.
    supabase.from("catalog_companies").select("company").eq("active", true).order("company").limit(500),
    supabase.from("catalog_jobs").select("id", { count: "exact", head: true }).is("gone_at", null),
  ]);
  // Until a location is chosen here, the list shows the places on the profile, ticked in the filter.
  // The filter form always sends `loc`, so clearing every place shows all of them.
  const chosen = readQuickFilters(sp);
  const mine = profile && show === "open" && !chosen.city.length && one("loc") !== "all" ? profilePlaces(profile.preferences.locations) : [];
  const quick = mine.length ? { ...chosen, city: mine } : chosen;
  const filter: FeedFilter = { q: one("q"), source: one("source"), show, match, sort, ...quick };
  const everywhere = (() => {
    const q = new URLSearchParams({ loc: "all" });
    for (const k of ["q", "source", "match", "sort", "mode", "days", "company"]) { const v = one(k); if (v) q.set(k, v); }
    return `/sources?${q}`;
  })();
  const due = profile ? deliveryDue(last, profile.id) : "fresh";
  // Only a first delivery for this profile (just approved) waits, so the list is not empty. The
  // hourly top-up and reading companies not read for a day run after the page is sent: the
  // candidate sees what is there now, and the rest on their next visit.
  if (due === "first") await deliverForMe(c).catch(log("jobs for you"));
  if (profile) {
    after(async () => {
      const filled = await fillCatalogIfStale(c, anonClient(), process.env.CRON_SECRET, 20_000).catch((e) => { log("company list")(e); return false; });
      if (filled || due === "stale") await deliverForMe(c, { force: filled }).catch(log("jobs for you"));
    });
  }
  // Matching usually has nothing to do, so the list is read at the same time and read again only
  // when matches changed.
  const [matching, firstFeed] = await Promise.all([
    refreshMatches(c, profile).catch(() => ({ profileVersion: null, stale: 0, updated: 0, failed: true as const })),
    listPage(),
  ]);
  const feed = matching.updated > 0 ? await listPage() : firstFeed;
  const companyNames = [...new Set([...(companies.data ?? []).map((r) => r.company), ...sources.map((s) => s.company)])].sort((a, b) => a.localeCompare(b));
  const companyCount = (companies.data ?? []).length;
  const jobCount = openJobs.count ?? 0;
  const searched = profile ? rolesFor(profile.preferences, profile.data) : "";
  const needsRoles = profile !== null && !hasRoles(profile.preferences, profile.data);
  const activeFilters = [chosen.city.length > 0, quick.mode, quick.days, quick.company, filter.source, match, show !== "open"].filter(Boolean).length;
  const filtered = Boolean(filter.q) || activeFilters > 0;
  const cities = profile ? (profile.preferences.locations || profile.data.location).split(/[,;/|\n]/).map((x) => x.trim()).filter((x) => x && x.length <= 30 && !/^(india|remote\b.*|anywhere in .*)$/i.test(x)).slice(0, 4) : [];
  const bySource = new Map(sources.map((s) => [s.id, s]));
  const here = (() => {
    const q = new URLSearchParams();
    for (const k of ["q", "source", "show", "match", "sort", "mode", "days", "company", "loc", "page", "page_dir"]) { const v = one(k); if (v) q.set(k, v); }
    for (const c of chosen.city) q.append("city", c);
    const s = q.toString();
    return s ? `/sources?${s}` : "/sources";
  })();

  return (
    <section className="mx-auto max-w-[960px] space-y-5">
      <div>
        <div className="page-title"><h1>Jobs</h1><TutorialButton page="jobs" /></div>
        <p className="text-sm text-muted mt-0.5">Matched roles from {companyCount} hiring companies, updated daily. <a href="#channels" className="link no-underline font-medium">Add sources →</a></p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      <InstallApp />
      {!profile && (
        <p className="notice notice-warn">Approve your <Link href="/profile" className="link">profile</Link>, with the roles you want, and matching jobs will appear here.</p>
      )}
      {needsRoles && (
        <p className="notice notice-warn">Add a headline or the roles you want to your <Link href="/profile" className="link">profile</Link> (for example &quot;Product Manager, Program Manager&quot;) and approve it. Jobs are picked by those roles and your skills.</p>
      )}

      <section aria-labelledby="found" className="space-y-3">
        <h2 id="found" className="sr-only">Jobs for you</h2>
        <form method="get" action="/sources" className="space-y-2">
          <div className="flex gap-2">
            <label className="flex-1 sm:max-w-sm">
              <span className="sr-only">Search jobs</span>
              <input name="q" type="search" defaultValue={filter.q} maxLength={80} placeholder="Title, company or location" className="input" />
            </label>
            <button className="btn">Search</button>
          </div>
          <input type="hidden" name="loc" value="all" />
          <CloseFilters />
          <div className="filter-chips" role="group" aria-label="Filters">
            <SortChip sort={sort} options={SORTS} />
            <FilterChip label="Location" value={quick.city.join(", ")}>
              {locationOptions([...quick.city, ...cities]).map((c) => (
                <label key={c} className="filter-option"><input type="checkbox" name="city" value={c} defaultChecked={quick.city.includes(c)} />{c}</label>
              ))}
            </FilterChip>
            <FilterChip label="Work mode" value={WORK_MODES.find((m) => m.key === quick.mode)?.label}>
              <label className="filter-option"><input type="radio" name="mode" value="" defaultChecked={!quick.mode} />Any</label>
              {WORK_MODES.map((m) => <label key={m.key} className="filter-option"><input type="radio" name="mode" value={m.key} defaultChecked={quick.mode === m.key} />{m.label}</label>)}
            </FilterChip>
            <FilterChip label="Found" value={NEW_WITHIN.find((d) => d.key === quick.days)?.label}>
              <label className="filter-option"><input type="radio" name="days" value="" defaultChecked={!quick.days} />Any time</label>
              {NEW_WITHIN.map((d) => <label key={d.key} className="filter-option"><input type="radio" name="days" value={d.key} defaultChecked={quick.days === d.key} />{d.label}</label>)}
            </FilterChip>
            <FilterChip label="Company" value={quick.company ?? (filter.source ? (filter.source === "catalog" ? "Job Hunter's list" : bySource.get(filter.source)?.company) : undefined)}>
              <label className="block">
                <span className="label">Name</span>
                <select name="company" defaultValue={quick.company ?? ""} className="input">
                  <option value="">All companies</option>
                  {companyNames.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="label">From</span>
                <select name="source" defaultValue={filter.source ?? ""} className="input">
                  <option value="">All</option>
                  <option value="catalog">Job Hunter&apos;s company list</option>
                  {sources.map((s) => <option key={s.id} value={s.id}>{s.company}</option>)}
                </select>
              </label>
            </FilterChip>
            <FilterChip label="Match" value={match ? MATCHES.find((m) => m.key === match)?.label : undefined}>
              {MATCHES.map((m) => <label key={m.key} className="filter-option"><input type="radio" name="match" value={m.key} defaultChecked={(match ?? "") === m.key} />{m.label}</label>)}
            </FilterChip>
            <FilterChip label="Show" value={show !== "open" ? SHOW.find((x) => x.key === show)?.label : undefined}>
              {SHOW.map((x) => <label key={x.key} className="filter-option"><input type="radio" name="show" value={x.key} defaultChecked={show === x.key} />{x.label}</label>)}
            </FilterChip>
          </div>
          {mine.length > 0 && (
            <p className="text-sm text-muted">Showing {mine.join(", ")}, from your profile. <Link href={everywhere} className="link">Show all locations</Link></p>
          )}
          {filtered && (
            <p className="flex items-center gap-3 text-sm text-muted">
              {activeFilters > 0 && <span>{activeFilters} {activeFilters === 1 ? "filter" : "filters"} on</span>}
              <Link href={activeFilters > 0 && filter.q ? `/sources?${new URLSearchParams({ q: filter.q })}` : "/sources"} className="link">{activeFilters > 0 ? "Reset" : "Clear search"}</Link>
            </p>
          )}
        </form>
        {sort === "pay" && feed.rows.length > 0 && (
          <p className="hint text-sm">Pay in {profile ? homeCurrency(profile.preferences) : "INR"} comes first, highest yearly figure first, then pay in other currencies (not converted), then jobs that do not state pay.</p>
        )}
        {matching.stale > 0 && <p className="hint text-sm">{matching.stale} jobs are still being matched. Reload to see them.</p>}
        {feed.rows.length === 0 ? (
          filtered ? <p className="card hint">No jobs match this search or filter.</p>
          : mine.length > 0 && jobCount > 0 && !needsRoles ? <p className="card">No open jobs for your roles in {mine.join(", ")} yet. <Link href={everywhere} className="link">Show all locations</Link> or <Link href="/profile#looking-for" className="link">change what you are looking for</Link>.</p>
          : profile && !needsRoles && jobCount === 0 ? <p className="card hint">The company list has not been read yet. Reload in a minute to see matched jobs.</p>
          : profile && !needsRoles ? (
            <div className="card space-y-2">
              <p>None of the {jobCount.toLocaleString("en-IN")} open roles on the list match the roles you are looking for: <strong>{searched}</strong>. <Link href="/profile#looking-for" className="link">Change roles</Link></p>
              <p className="hint text-sm">The list is mostly technology companies hiring in India and remotely. Try the job titles companies use (for example &quot;Product Manager, Program Manager&quot;) in your profile. New roles arrive every morning, and you can still <Link href="/jobs/new" className="link">add a job yourself</Link>.</p>
            </div>
          ) : <p className="card hint">Jobs that match your profile will appear here.</p>
        ) : (
          <ul className="space-y-2">
            {feed.rows.map((f) => <FoundRow key={f.id} f={f} source={f.source_id ? bySource.get(f.source_id) : undefined} back={here} profile={profile} />)}
          </ul>
        )}
        <Pager path="/sources" param="page" older={feed.older} newer={feed.newer} current={sp} label="Jobs for you" />
      </section>

      <section aria-labelledby="channels" className="space-y-3">
        <div>
          <h2 id="channels" className="scroll-mt-4">More places to find jobs</h2>
          <p className="hint text-sm">Follow these and we read them every morning. Their jobs appear in the list above.</p>
        </div>
        <ul className="grid gap-3 md:grid-cols-3">
          {CHANNELS.map((ch) => {
            const followed = sources.find((s) => s.feed_url === ch.url);
            return (
              <li key={ch.id} className="card flex flex-col gap-2">
                <h3 className="font-medium">{ch.name}</h3>
                <p className="text-sm hint">{ch.about}</p>
                <p className="text-sm hint mt-auto">From <a className="link" href={ch.siteUrl} target="_blank" rel="noopener noreferrer">{ch.site}</a></p>
                <form action={followed ? removeSourceAction : followChannelAction}>
                  {followed ? <input type="hidden" name="source_id" value={followed.id} /> : <input type="hidden" name="channel" value={ch.id} />}
                  <SubmitButton className="btn">{followed ? "Stop following" : "Follow"}<span className="sr-only"> {ch.name}</span></SubmitButton>
                </form>
              </li>
            );
          })}
        </ul>
        <details className="card [&[open]>summary]:mb-4">
          <summary className="cursor-pointer font-medium">Companies you want to work for</summary>
          <CompanyRadar roles={searched} />
          <details className="text-sm mt-4">
            <summary className="cursor-pointer hint">Have the company&apos;s job board link?</summary>
            <form action={addSourceAction} className="mt-2 grid gap-3 md:grid-cols-[2fr_1fr_auto] md:items-end">
              <label className="block">
                <span className="label">Careers page link</span>
                <input name="board" required maxLength={500} placeholder="https://jobs.lever.co/company" className="input w-full" />
              </label>
              <label className="block">
                <span className="label">Company name <span className="hint">(optional)</span></span>
                <input name="company" maxLength={200} className="input w-full" />
              </label>
              <SubmitButton>Follow</SubmitButton>
            </form>
            <p className="hint mt-2">Works with boards hosted on Greenhouse, Lever and Ashby.</p>
          </details>
        </details>
        <details id={ALERT_SECTION} className="card [&[open]>summary]:mb-4">
          <summary className="cursor-pointer font-medium">Job alert from Google <span className="hint text-sm font-normal">(needs a Google account)</span></summary>
          <GoogleAlertBuilder roles={rolePhrases(searched).slice(0, 5)} cities={cities} />
        </details>
        {sources.length > 0 && (
          <div className="card">
            <h3 className="font-medium">What you follow</h3>
            <ul className="divide-y divide-border">
              {sources.map((s) => <SourceRow key={s.id} s={s} roles={searched} profileSince={profile?.approved_at ?? null} />)}
            </ul>
            <p className="hint text-sm">Each can be checked once every 10 minutes.</p>
          </div>
        )}
      </section>
    </section>
  );
}

function SourceRow({ s, roles, profileSince }: { s: JobSource; roles: string; profileSince: string | null }) {
  // Ready-made channels keep only jobs for the candidate's roles, so say which roles were looked for.
  const byRole = Boolean(roles && channelByUrl(s.feed_url) && s.last_status === "ok");
  const outdated = byRole && Boolean(profileSince && s.last_checked_at && Date.parse(profileSince) > Date.parse(s.last_checked_at));
  const status = s.last_status === "ok" ? `${s.last_found ?? 0} open ${s.last_found === 1 ? "job" : "jobs"}, checked ${date(s.last_checked_at)}`
    : s.last_status ? s.last_error ?? "Last check failed." : "Not checked yet.";
  return (
    <li className="py-3 flex flex-wrap items-center gap-3">
      <div className="mr-auto min-w-0">
        <p className="font-medium">{s.company}</p>
        <p className={`text-sm ${s.last_status && s.last_status !== "ok" ? "text-bad" : "hint"}`}>
          {s.feed_url ? sourceLabel(s) : `${sourceLabel(s)} board “${s.board}”`} · {status}
        </p>
        {outdated ? <p className="text-sm hint">Your profile has changed since. Check now to look for “{roles}”.</p>
          : byRole && s.last_found === 0 && <p className="text-sm">No jobs for “{roles}” there. <Link href="/profile#looking-for" className="link">Change roles</Link></p>}
      </div>
      <form action={checkSourceAction}>
        <input type="hidden" name="source_id" value={s.id} />
        <SubmitButton>Check now</SubmitButton>
      </form>
      <form action={removeSourceAction}>
        <input type="hidden" name="source_id" value={s.id} />
        <SubmitButton>Remove</SubmitButton>
      </form>
    </li>
  );
}

function FoundRow({ f, source, back, profile }: { f: FoundJob; source?: JobSource; back: string; profile: Awaited<ReturnType<typeof getApprovedProfile>> }) {
  // The same fit check a saved job gets, worked out here and not stored: plain wording comparison, no AI.
  const fit = profile ? scoreJobFit(profile.data, profile.preferences, {
    title: f.title, company: f.company, location: f.location, description: postingText(f),
  }) : null;
  const credit = channelByUrl(source?.feed_url);
  const facts = [f.location, f.workplace ? WORKPLACE[f.workplace] : "", f.employment_type, f.department].filter(Boolean);
  return (
    <li className="card space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="mr-auto text-[17px] font-semibold">{f.title}</h3>
        <span className="hint text-sm">Found {date(f.first_seen_at)}{f.published_at ? ` · posted ${date(f.published_at)}` : ""}</span>
      </div>
      <p className="text-sm">{f.company}{facts.length ? ` · ${facts.join(" · ")}` : ""}</p>
      {f.match?.skills && f.match.skills.length > 0 && (
        <p className="text-sm"><span className="text-ok font-medium">Your skills it asks for:</span> {f.match.skills.slice(0, 6).join(", ")}{f.match.skills.length > 6 ? ` +${f.match.skills.length - 6} more` : ""}</p>
      )}
      {f.match && <MatchLine m={f.match} />}
      {fit && (
        <div className="text-sm space-y-1" data-testid="card-fit">
          <p className="m-0">
            <span className="text-secondary">Fit check: </span>
            {fit.percentage !== null
              ? <><span className={`font-semibold ${fitTone(fit.percentage)}`}>{fit.percentage}%</span> <span className="font-semibold">{fit.bucket}</span><span className="hint"> · {fit.matched} of {fit.checked} requirements shown in your profile</span></>
              : <><span className="font-semibold">Open to check</span><span className="hint"> · too little of this posting is here to score it. Save it to read the full description.</span></>}
          </p>
          {fit.percentage !== null && <FitDetails result={fit.assessment} level={4} />}
        </div>
      )}
      <PayLine f={f} />
      {f.summary && <p className="text-sm hint line-clamp-3">{f.summary}</p>}
      {f.gone_at && <p className="text-sm notice notice-warn">{source?.feed_url ? "No longer in this feed since" : "No longer listed on the board since"} {date(f.gone_at)}.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {f.saved_job_id ? (
          <Link href={`/jobs/${f.saved_job_id}`} className="btn">Open on your board</Link>
        ) : (
          <form action={saveFoundAction}>
            <input type="hidden" name="found_id" value={f.id} />
            <input type="hidden" name="back" value={back} />
            <SubmitButton>Save<span className="sr-only"> {f.title}</span></SubmitButton>
          </form>
        )}
        {!f.saved_job_id && (
          <form action={dismissAction}>
            <input type="hidden" name="found_id" value={f.id} />
            <input type="hidden" name="back" value={back} />
            {f.dismissed_at && <input type="hidden" name="undo" value="1" />}
            <SubmitButton>{f.dismissed_at ? "Show again" : "Hide"}<span className="sr-only"> {f.title}</span></SubmitButton>
          </form>
        )}
        <a href={f.url} target="_blank" rel="noopener noreferrer" className="link text-sm">
          View posting<span className="sr-only"> for {f.title} (opens in a new tab)</span>
        </a>
        {source && <span className="hint text-xs">via {credit ? <a className="link" href={credit.siteUrl} target="_blank" rel="noopener noreferrer">{credit.site}</a> : sourceLabel(source)}</span>}
      </div>
    </li>
  );
}

/** The posted pay as the employer wrote it, or that none is stated. Pay in another currency is never converted. */
function PayLine({ f }: { f: Pick<FoundJob, "compensation" | "pay_currency" | "pay_home"> }) {
  return (
    <p className="text-sm" data-testid="card-pay">
      <span className="text-secondary">Pay: </span>
      {f.compensation
        ? <><span className="font-medium">{f.compensation}</span>{f.pay_home === false && f.pay_currency && <span className="hint"> · in {f.pay_currency}, not converted</span>}</>
        : <span className="hint">Not stated</span>}
    </p>
  );
}
