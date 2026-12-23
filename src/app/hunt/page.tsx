import Link from "next/link";
import { BriefingPill } from "@/components/assistant/Briefing";
import { pillText } from "@/lib/assistant";
import { briefingSteps } from "@/lib/services/assistant";
import { redirect } from "next/navigation";
import { ConfirmBanner } from "@/components/ConfirmBanner";
import { DocumentCard } from "@/components/DocumentCard";
import { Flash } from "@/components/Flash";
import { HandoffPanel } from "@/components/HandoffPanel";
import { MatchLine } from "@/components/MatchLine";
import { OpenEmployerSite } from "@/components/OpenEmployerSite";
import { SubmitButton } from "@/components/SubmitButton";
import { AnswerMemory } from "@/components/hunt/AnswerMemory";
import { HuntBar } from "@/components/hunt/HuntBar";
import { ReferralBadge } from "@/components/contacts/ReferralBadge";
import { PrepareButton } from "@/components/hunt/PrepareButton";
import { QuestionsForm } from "@/components/hunt/QuestionsForm";
import { engineName } from "@/lib/ai/providers";
import { requireUser } from "@/lib/auth";
import { byokEnabled, listAiConnections } from "@/lib/services/ai-connections";
import { bannerDue, getJobWithApplication } from "@/lib/services/applications";
import { cvForDocument, listDocuments } from "@/lib/services/documents";
import { freshen } from "@/lib/services/freshen";
import { hostedEnabled } from "@/lib/ai/hosted";
import { ADAPT_RUN, FULL_RUN, getAgentQuota, getHostedQuota, pickEngine } from "@/lib/services/hunt";
import { suggestInsiders } from "@/lib/credits";
import { countApplications, listQueue, listReady, reviewOrder, safeLink, type QueueItem, type ReadyItem } from "@/lib/services/hunt-page";
import { listAnswers } from "@/lib/services/prep";
import { getProfileState } from "@/lib/services/profile";
import { contactsAt } from "@/lib/services/referrals";
import { sourcesEnabled } from "@/lib/services/sources";
import type { Ctx } from "@/lib/services/types";
import { markAppliedAction, skipMatchAction, startHandoffAction } from "./actions";
import { SkipNote } from "@/components/hunt/SkipNote";
import { CloseFilters } from "@/components/CloseFilters";
import { SortChip } from "@/components/FilterChip";
import { fitTone } from "@/components/FitDetails";
import { HUNT_SORTS, fitLabel, readSort } from "@/lib/fit/order";
import type { HuntSort } from "@/lib/services/hunt";
import { skippedJob } from "@/lib/services/sort-rules";
import { isUuid } from "@/lib/services/types";
import { TutorialButton } from "@/components/TutorialButton";

export const metadata = { title: "Hunt · Job Hunter" };
// Reading companies not read for a day (up to 20 s) runs after the page is sent, within this limit.
export const maxDuration = 60;

type Profile = NonNullable<Awaited<ReturnType<typeof getProfileState>>["approved"]>;
const VIEWS = ["matches", "ready"] as const;

export default async function HuntPage({ searchParams }: PageProps<"/hunt">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const c = { supabase, userId: user.id };
  const view = VIEWS.find((v) => v === sp.view) ?? "matches";
  const picked = typeof sp.job === "string" ? sp.job : null;
  const sort = readSort(sp.sort, HUNT_SORTS) as HuntSort;
  const byok = byokEnabled();

  const [{ approved: profile, draft }, ready, tracked, ownQuota, connections, hostedQuota] = await Promise.all([
    getProfileState(c), listReady(c), countApplications(c), getAgentQuota(c), byok ? listAiConnections(c) : [], hostedEnabled().then((on) => (on ? getHostedQuota(c) : null)),
  ]);
  if (!profile && !draft && tracked === 0) redirect("/profile");
  if (profile && sourcesEnabled() && view === "matches") await freshen(c, profile);
  const engine = pickEngine(connections, hostedQuota !== null);
  const hosted = engine?.kind === "hosted" ? hostedQuota : null;
  const quota = hosted ?? ownQuota;
  const ask = !!hosted && !hosted.agreed;
  const canAdapt = !!engine && quota.remaining >= ADAPT_RUN && !!profile;
  const [queue, briefing] = await Promise.all([listQueue(c, profile?.id ?? null, canAdapt && view === "matches" ? profile.data : undefined, { sort, fitFor: profile }), briefingSteps(c, profile?.id ?? null)]);
  const pill = pillText(briefing);
  // Just skipped a match: the message comes with Undo and an optional reason.
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  const skipped = view === "matches" && !one(sp.err) && one(sp.ok) && isUuid(one(sp.skipped)) ? one(sp.skipped)! : null;
  const skippedRule = skipped && isUuid(one(sp.rule)) ? one(sp.rule) : null;
  const skippedFor = skipped && !skippedRule ? await skippedJob(c, skipped) : null;

  // With no AI to draft with, or no runs left, jobs are prepared through the candidate's own AI app.
  const automatic = !!engine && quota.remaining >= FULL_RUN && !!profile;
  const tabs = [
    { view: "matches", label: "Today's matches", short: "Matches", count: queue.matches + queue.items.filter((i) => !i.foundId).length },
    { view: "ready", label: "Ready for review", short: "Ready", count: ready.total },
  ] as const;

  // One orange button a screen: the Hunt Agent's when it can run, otherwise the best match's.
  const agentCanRun = !!profile && !!engine && quota.remaining >= FULL_RUN && queue.matches > 0;

  return (
    <section className="mx-auto max-w-[960px] space-y-4">
      {pill && <BriefingPill text={pill} />}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="page-title"><h1>Hunt</h1><TutorialButton page="hunt" /></div>
        <nav aria-label="Hunt views" className="seg">
          {tabs.map((t) => (
            <Link key={t.view} href={`/hunt?view=${t.view}`} aria-current={view === t.view ? "page" : undefined}>
              <span className="hidden sm:inline">{t.label}</span><span className="sm:hidden">{t.short}</span>
              <span className="seg-count"> {t.count}</span>
            </Link>
          ))}
        </nav>
      </div>
      <p className="text-secondary">{view === "matches"
        ? "Pick a match and prepare your CV and cover note. You check every word before you apply."
        : "Check each draft, then apply on the employer's own site."}</p>
      {!profile && <p className="notice notice-warn">Approve your <Link href="/profile" className="link">profile</Link> to see matches and prepare applications.</p>}
      {(byok || engine) && profile && (
        <HuntBar
          engine={engine?.kind === "own" ? engineName(engine.provider, engine.model) : null}
          hosted={hosted && { ask }}
          canConnect={byok}
          keyRejected={engine?.kind !== "own" && connections.length > 0}
          quota={{ cap: quota.cap, remaining: quota.remaining, resets: new Date(quota.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "UTC" }),
            ...(hosted ? { monthly: hosted.monthly, extra: hosted.extra, insiderWaiting: hosted.insiderWaiting, suggestInsiders: suggestInsiders(hosted) } : {}) }}
          matches={queue.matches}
          main={view === "matches" && !picked && agentCanRun}
          sort={sort}
        />
      )}
      {skipped ? <SkipNote ok={one(sp.ok)!} foundId={skipped} job={skippedFor} ruleId={skippedRule} /> : <Flash ok={sp.ok} err={sp.err} />}
      {view === "matches" && <Matches c={c} profile={profile} queue={queue} picked={picked} automatic={automatic} ask={ask} agentCanRun={agentCanRun} sort={sort} />}
      {view === "ready" && <Ready c={c} profile={profile} ready={ready} picked={picked} automatic={automatic} ask={ask} />}
    </section>
  );
}

// ---------- Today's matches ----------

async function Matches({ c, profile, queue, picked, automatic, ask, agentCanRun, sort }: { c: Ctx; profile: Profile | null; queue: Awaited<ReturnType<typeof listQueue>>; picked: string | null; automatic: boolean; ask: boolean; agentCanRun: boolean; sort: HuntSort }) {
  const [byHand, known] = await Promise.all([
    profile && picked ? getJobWithApplication(c, picked) : null,
    contactsAt(c, queue.items.map((i) => i.company)),
  ]);
  const shown = queue.items.filter((i) => i.foundId).length;
  return (
    <div className="space-y-3">
      {byHand && profile && (
        <section aria-labelledby="by-hand" className="card space-y-3">
          <div className="flex items-start gap-3">
            <h2 id="by-hand" className="mr-auto">Prepare {byHand.job.title} at {byHand.job.company}</h2>
            <Link href="/hunt?view=matches" className="btn">Close</Link>
          </div>
          <HandoffPanel key={byHand.job.id} jobId={byHand.job.id} company={byHand.job.company} facts={profile.data.facts.map((f) => ({ id: f.id, kind: f.kind, text: f.text }))} hasName={!!profile.data.full_name}
            back={`/hunt?view=matches&job=${byHand.job.id}`} next={`/hunt?view=ready&job=${byHand.job.id}`} />
        </section>
      )}
      {queue.matches > 1 && (
        <form method="get" action="/hunt" className="space-y-1">
          <input type="hidden" name="view" value="matches" />
          <CloseFilters />
          <div className="filter-chips" role="group" aria-label="Order">
            <SortChip sort={sort} options={HUNT_SORTS} />
          </div>
          {sort === "pay" && <p className="hint text-sm">Pay in your currency comes first, highest yearly figure first, then pay in other currencies (not converted), then jobs that do not state pay.</p>}
        </form>
      )}
      {queue.items.length === 0 ? (
        <div className="card space-y-2">
          <p>Nothing is waiting to be prepared.</p>
          <p className="hint">{profile && sourcesEnabled()
            ? <>New matches arrive every morning. <Link href="/sources" className="link">Jobs</Link> shows everything we look through, and you can <Link href="/jobs/new" className="link">add a job yourself</Link>.</>
            : <><Link href="/jobs/new" className="link">Add a job</Link> and it will wait here until you prepare it.</>}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {queue.items.map((i, n) => <QueueCard key={i.foundId ?? i.jobId} i={i} known={known} automatic={automatic} ask={ask} canPrepare={!!profile} main={n === 0 && !byHand && !agentCanRun} />)}
        </ul>
      )}
      {queue.matches > shown && <p className="hint">The best {shown} of {queue.matches} matches are shown. <Link href={`/sources?match=fits&sort=${sort}`} className="link">See the rest in Jobs</Link></p>}
    </div>
  );
}

function QueueCard({ i, known, automatic, ask, canPrepare, main }: { i: QueueItem; known: Awaited<ReturnType<typeof contactsAt>>; automatic: boolean; ask: boolean; canPrepare: boolean; main: boolean }) {
  const url = safeLink(i.url);
  const skills = i.match?.skills ?? [];
  const ids = (
    <>
      {i.foundId && <input type="hidden" name="found_id" value={i.foundId} />}
      {i.jobId && <input type="hidden" name="job_id" value={i.jobId} />}
    </>
  );
  return (
    <li id={i.foundId ? `match-${i.foundId}` : undefined} className="card space-y-2 scroll-mt-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="mr-auto">{i.title}</h2>
        <span className="tag">{i.source}</span>
      </div>
      <p className="text-sm">{i.company}{i.location ? ` · ${i.location}` : ""}</p>
      {i.lowered && <p className="text-xs text-warn">{i.lowered}. <Link href="/profile#sorted-lower" className="link">Change</Link></p>}
      <ReferralBadge company={i.company} known={known} />
      {skills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="font-medium">Why it matches:</span>
          {skills.slice(0, 6).map((s) => <span key={s} className="tag tag-ok">{s}</span>)}
          {skills.length > 6 && <span className="hint">+{skills.length - 6} more</span>}
        </div>
      )}
      {i.match ? <MatchLine m={i.match} /> : <p className="hint">You saved this job. It has no drafts yet.</p>}
      <p className="text-sm flex flex-wrap gap-x-4 gap-y-1">
        <span data-testid="card-fit"><span className="text-secondary">Fit: </span>{i.fitPct !== null
          ? <><span className={`font-semibold ${fitTone(i.fitPct)}`}>{i.fitPct}%</span> <span className="font-semibold">{fitLabel(i.fitPct)}</span></>
          : <span className="hint">Open to check</span>}</span>
        <span data-testid="card-pay"><span className="text-secondary">Pay: </span>{i.pay
          ? <><span className="font-medium">{i.pay}</span>{i.payForeign && <span className="hint"> · in {i.payForeign}, not converted</span>}</>
          : <span className="hint">Not stated</span>}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {canPrepare && (automatic || i.donorPackage) && (
          <PrepareButton foundId={i.foundId} jobId={i.jobId} title={i.title} main={main} donor={i.donorPackage} fresh={automatic} ask={ask} />)}
        {canPrepare && !automatic && (
          <form action={startHandoffAction}>{ids}<SubmitButton className={main && !i.donorPackage ? "btn btn-primary" : "btn"}>Prepare<span className="sr-only"> {i.title}</span></SubmitButton></form>
        )}
        <form action={skipMatchAction}>{ids}<SubmitButton>{i.jobId ? "Close job" : "Skip"}<span className="sr-only"> {i.title}</span></SubmitButton></form>
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="link text-sm">View posting<span className="sr-only"> for {i.title} (opens in a new tab)</span></a>}
      </div>
    </li>
  );
}

// ---------- Ready for review ----------

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const state = (r: ReadyItem) => (r.drafts ? `${many(r.drafts, "draft")} to review` : r.approved ? "Approved, ready to send" : "No drafts yet");

async function Ready({ c, profile, ready, picked, automatic, ask }: { c: Ctx; profile: Profile | null; ready: Awaited<ReturnType<typeof listReady>>; picked: string | null; automatic: boolean; ask: boolean }) {
  if (ready.items.length === 0) {
    return (
      <div className="card space-y-1">
        <p>Nothing to review yet.</p>
        <p className="hint">Prepare a job from <Link href="/hunt?view=matches" className="link">Today&apos;s matches</Link> and its drafts wait here for you to check.</p>
      </div>
    );
  }
  const chosen = ready.items.find((r) => r.job.id === picked);
  // Wide screens always show a package beside the list; on a phone the list comes first.
  const item = chosen ?? ready.items[0];
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)] items-start">
      <ul aria-label="Applications to review" className={`card !p-0 overflow-hidden divide-y divide-[var(--line)] ${chosen ? "hidden lg:block" : ""}`}>
        {ready.items.map((r) => (
          <li key={r.application.id}>
            <Link href={`/hunt?view=ready&job=${r.job.id}`} className="hunt-pick" aria-current={r === item ? "true" : undefined}>
              <span className="block font-medium">{r.job.title}</span>
              <span className="block text-sm">{r.job.company}</span>
              <span className="block hint">{state(r)}</span>
            </Link>
          </li>
        ))}
        {ready.total > ready.items.length && <li className="p-3 text-sm"><Link href="/track?stage=preparing" className="link">See all {ready.total} on Track</Link></li>}
      </ul>
      <div className={chosen ? "" : "hidden lg:block"}>
        <Review key={item.job.id} c={c} profile={profile} item={item} automatic={automatic} ask={ask} />
      </div>
    </div>
  );
}

/** The check before applying: the drafts, the answers, then the employer's site. Job Hunter never submits anything. */
async function Review({ c, profile, item, automatic, ask }: { c: Ctx; profile: Profile | null; item: ReadyItem; automatic: boolean; ask: boolean }) {
  const { application: app, job } = item;
  const here = `/hunt?view=ready&job=${job.id}`;
  const [docs, answers, known] = await Promise.all([listDocuments(c, job.id), listAnswers(c), contactsAt(c, [job.company])]);
  // The newest of each kind is the package; earlier versions stay on the job's page.
  const latest = (["cv_wording", "cover_letter"] as const).map((k) => docs.rows.find((d) => d.kind === k)).filter((d) => d !== undefined);
  const unplaced = new Map(await Promise.all(latest.filter((d) => d.kind === "cv_wording" && d.status === "approved")
    .map(async (d) => [d.id, (await cvForDocument(c, d).catch(() => null))?.cv.unplaced.length ?? 0] as const)));
  const toApprove = latest.filter((d) => d.status === "draft").length;
  const next = latest.find((d) => d.status === "draft"); // the one main action: approve this, and after the last one, apply
  const toConfirm = answers.filter((a) => a.confidence === "inferred").length;
  const left = [toApprove && `approve ${many(toApprove, "draft")}`, toConfirm && `check ${many(toConfirm, "drafted answer")}`].filter(Boolean);
  return (
    <article aria-labelledby="review-h" className="space-y-4">
      <div>
        <Link href="/hunt?view=ready" className="hint hover:underline lg:hidden">← All applications to review</Link>
        <h2 id="review-h" className="!text-xl">{job.title}</h2>
        <p className="text-muted">{job.company}{job.location ? ` · ${job.location}` : ""} · <Link href={`/jobs/${job.id}`} className="link">Job details</Link></p>
        <ReferralBadge company={job.company} known={known} />
      </div>
      {bannerDue(app) && <ConfirmBanner cards={[{ ...app, job }]} back="/hunt?view=ready" />}

      <section aria-labelledby="drafts-h" className="space-y-3">
        <h3 id="drafts-h" className="font-bold">CV and cover note</h3>
        {latest.map((d) => <DocumentCard key={d.id} doc={d} jobId={job.id} currentJob={job} unplaced={unplaced.get(d.id)} back={here} main={d === next} />)}
        {docs.rows.length > latest.length && <p className="hint">Earlier versions are on the <Link href={`/jobs/${job.id}`} className="link">job&apos;s page</Link>.</p>}
        {latest.length === 0 && (!profile ? <p className="card hint">Approve your profile to prepare this application.</p>
          : automatic ? (
            <div className="card space-y-2">
              <p>This application has no drafts yet.</p>
              <div className="flex flex-wrap items-center gap-2"><PrepareButton foundId={null} jobId={job.id} title={job.title} ask={ask} /></div>
            </div>
          ) : (
            <details className="card">
              <summary className="cursor-pointer font-medium">No drafts yet. Prepare with your own AI app</summary>
              <div className="mt-3"><HandoffPanel jobId={job.id} company={job.company} facts={profile.data.facts.map((f) => ({ id: f.id, kind: f.kind, text: f.text }))} hasName={!!profile.data.full_name} back={here} next={here} /></div>
            </details>
          ))}
      </section>

      <section aria-labelledby="answers-h" className="card space-y-2">
        <h3 id="answers-h" className="font-bold">Screening questions and memory</h3>
        <p className="hint">Your saved answers, for every application. Change or add them on <Link href="/answers" className="link">Saved answers</Link>.</p>
        {answers.length > 0 ? <AnswerMemory answers={reviewOrder(answers)} /> : <p className="text-sm">No answers saved yet.</p>}
        {automatic && !ask && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">Does this employer ask other questions?</summary>
            <QuestionsForm jobId={job.id} />
          </details>
        )}
      </section>

      <section aria-labelledby="apply-h" className="card space-y-3">
        <h3 id="apply-h" className="font-bold">Apply</h3>
        {left.length > 0 && <p className="notice notice-warn">Before you apply: {left.join(" and ")}.</p>}
        <OpenEmployerSite applicationId={app.id} defaultUrl={app.employer_url ?? job.source_url ?? ""} label="Open employer application" main={latest.length > 0 && !next} />
        <form action={markAppliedAction} className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
          <input type="hidden" name="job_id" value={job.id} />
          <SubmitButton>Mark as applied</SubmitButton>
          <span className="hint">Once you have submitted it yourself. Moves it to Applied on Track.</span>
        </form>
      </section>
    </article>
  );
}
