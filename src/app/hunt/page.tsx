import Link from "next/link";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { ConfirmBanner } from "@/components/ConfirmBanner";
import { DocumentCard } from "@/components/DocumentCard";
import { Flash } from "@/components/Flash";
import { HandoffPanel } from "@/components/HandoffPanel";
import { MatchLine } from "@/components/MatchLine";
import { OpenEmployerSite } from "@/components/OpenEmployerSite";
import { SubmitButton } from "@/components/SubmitButton";
import { AnswerMemory } from "@/components/hunt/AnswerMemory";
import { HuntBar } from "@/components/hunt/HuntBar";
import { PrepareButton } from "@/components/hunt/PrepareButton";
import { QuestionsForm } from "@/components/hunt/QuestionsForm";
import { engineName } from "@/lib/ai/providers";
import { requireUser } from "@/lib/auth";
import { byokEnabled, listAiConnections } from "@/lib/services/ai-connections";
import { bannerDue, getJobWithApplication } from "@/lib/services/applications";
import { deliverForMe, deliveryDue, fillCatalogIfStale, lastDelivery } from "@/lib/services/catalog";
import { cvForDocument, listDocuments } from "@/lib/services/documents";
import { getAgentQuota, pickConnection } from "@/lib/services/hunt";
import { listQueue, listReady, pipelineCounts, reviewOrder, safeLink, type QueueItem, type ReadyItem } from "@/lib/services/hunt-page";
import { listAnswers } from "@/lib/services/prep";
import { getProfileState } from "@/lib/services/profile";
import { refreshMatches, sourcesEnabled } from "@/lib/services/sources";
import type { Ctx } from "@/lib/services/types";
import { anonClient } from "@/lib/supabase/anon";
import { markAppliedAction, skipMatchAction, startHandoffAction } from "./actions";

export const metadata = { title: "Hunt · Job Hunter" };
// Reading companies not read for a day (up to 20 s) runs after the page is sent, within this limit.
export const maxDuration = 60;

type Profile = NonNullable<Awaited<ReturnType<typeof getProfileState>>["approved"]>;
const VIEWS = ["matches", "ready", "pipeline"] as const;
const log = (what: string) => (e: unknown) => console.error(`[${what}]`, e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");

/** New postings and matches, as on Find jobs: only a first delivery for this profile waits. If it cannot run, the page still shows what is there. */
async function freshen(c: Ctx, profile: Profile) {
  const last = await lastDelivery(c).catch((e) => { log("jobs for you")(e); return null; });
  const due = deliveryDue(last, profile.id);
  if (due === "first") await deliverForMe(c).catch(log("jobs for you"));
  after(async () => {
    const filled = await fillCatalogIfStale(c, anonClient(), process.env.CRON_SECRET, 20_000).catch((e) => { log("company list")(e); return false; });
    if (filled || due === "stale") await deliverForMe(c, { force: filled }).catch(log("jobs for you"));
  });
  await refreshMatches(c, profile).catch(log("matching"));
}

export default async function HuntPage({ searchParams }: PageProps<"/hunt">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const c = { supabase, userId: user.id };
  const view = VIEWS.find((v) => v === sp.view) ?? "matches";
  const picked = typeof sp.job === "string" ? sp.job : null;
  const byok = byokEnabled();

  const [{ approved: profile, draft }, ready, pipeline, quota, connections] = await Promise.all([
    getProfileState(c), listReady(c), pipelineCounts(c), getAgentQuota(c), byok ? listAiConnections(c) : [],
  ]);
  if (!profile && !draft && pipeline.total === 0) redirect("/profile");
  if (profile && sourcesEnabled() && view === "matches") await freshen(c, profile);
  const queue = await listQueue(c, profile?.id ?? null);

  const connection = pickConnection(connections);
  // With no usable key, or no runs left, jobs are prepared through the candidate's own AI app.
  const automatic = !!connection && quota.remaining > 0 && !!profile;
  const tabs = [
    { view: "matches", label: "Today's Matches", short: "Matches", count: queue.matches + queue.items.filter((i) => !i.foundId).length },
    { view: "ready", label: "Ready for Review", short: "Ready", count: ready.total },
    { view: "pipeline", label: "Pipeline", short: "Pipeline", count: null },
  ] as const;

  return (
    <section className="space-y-4">
      <div>
        <h1>Hunt</h1>
        <p className="hint">Pick a match, prepare your CV and cover note, check every word, then apply on the employer&apos;s site yourself.</p>
      </div>
      {!profile && <p className="notice notice-warn">Approve your <Link href="/profile" className="link">profile</Link> to see matches and prepare applications.</p>}
      {byok && profile && (
        <HuntBar
          engine={connection ? engineName(connection.provider, connection.default_model) : null}
          keyRejected={!connection && connections.length > 0}
          quota={{ cap: quota.cap, remaining: quota.remaining, resets: new Date(quota.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "UTC" }) }}
          matches={queue.matches}
        />
      )}
      <nav aria-label="Hunt views" className="inline-flex max-w-full border border-border rounded-lg p-0.5 bg-surface">
        {tabs.map((t) => (
          <Link key={t.view} href={`/hunt?view=${t.view}`} aria-current={view === t.view ? "page" : undefined}
            className={`px-3 py-1.5 rounded-md text-sm whitespace-nowrap ${view === t.view ? "bg-soft font-semibold" : "text-muted hover:text-foreground"}`}>
            <span className="hidden sm:inline">{t.label}</span><span className="sm:hidden">{t.short}</span>
            {t.count !== null && <span className="text-muted font-normal"> {t.count}</span>}
          </Link>
        ))}
      </nav>
      <Flash ok={sp.ok} err={sp.err} />
      {view === "matches" && <Matches c={c} profile={profile} queue={queue} picked={picked} automatic={automatic} />}
      {view === "ready" && <Ready c={c} profile={profile} ready={ready} picked={picked} automatic={automatic} />}
      {view === "pipeline" && <PipelineCounts ready={ready.total} applied={pipeline.applied} interviewing={pipeline.interviewing} />}
    </section>
  );
}

// ---------- Today's matches ----------

async function Matches({ c, profile, queue, picked, automatic }: { c: Ctx; profile: Profile | null; queue: Awaited<ReturnType<typeof listQueue>>; picked: string | null; automatic: boolean }) {
  const byHand = profile && picked ? await getJobWithApplication(c, picked) : null;
  const shown = queue.items.filter((i) => i.foundId).length;
  return (
    <div className="space-y-3">
      {byHand && profile && (
        <section aria-labelledby="by-hand" className="card space-y-3">
          <div className="flex items-start gap-3">
            <h2 id="by-hand" className="mr-auto">Prepare {byHand.job.title} at {byHand.job.company}</h2>
            <Link href="/hunt?view=matches" className="btn">Close</Link>
          </div>
          <HandoffPanel key={byHand.job.id} jobId={byHand.job.id} company={byHand.job.company} facts={profile.data.facts.map((f) => ({ id: f.id, text: f.text }))} hasName={!!profile.data.full_name}
            back={`/hunt?view=matches&job=${byHand.job.id}`} next={`/hunt?view=ready&job=${byHand.job.id}`} />
        </section>
      )}
      {queue.items.length === 0 ? (
        <div className="card space-y-2">
          <p>Nothing is waiting to be prepared.</p>
          <p className="hint">{profile && sourcesEnabled()
            ? <>New matches arrive every morning. <Link href="/sources" className="link">Find jobs</Link> shows everything we look through, and you can <Link href="/jobs/new" className="link">add a job yourself</Link>.</>
            : <><Link href="/jobs/new" className="link">Add a job</Link> and it will wait here until you prepare it.</>}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {queue.items.map((i) => <QueueCard key={i.foundId ?? i.jobId} i={i} automatic={automatic} canPrepare={!!profile} />)}
        </ul>
      )}
      {queue.matches > shown && <p className="hint">The best {shown} of {queue.matches} matches are shown. <Link href="/sources?match=fits" className="link">See the rest on Find jobs</Link></p>}
    </div>
  );
}

function QueueCard({ i, automatic, canPrepare }: { i: QueueItem; automatic: boolean; canPrepare: boolean }) {
  const url = safeLink(i.url);
  const skills = i.match?.skills ?? [];
  const ids = (
    <>
      {i.foundId && <input type="hidden" name="found_id" value={i.foundId} />}
      {i.jobId && <input type="hidden" name="job_id" value={i.jobId} />}
    </>
  );
  return (
    <li className="card space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="mr-auto">{i.title}</h2>
        <span className="tag">{i.source}</span>
      </div>
      <p className="text-sm">{i.company}{i.location ? ` · ${i.location}` : ""}</p>
      {skills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="font-medium">Why it matches:</span>
          {skills.slice(0, 6).map((s) => <span key={s} className="tag tag-ok">{s}</span>)}
          {skills.length > 6 && <span className="hint">+{skills.length - 6} more</span>}
        </div>
      )}
      {i.match ? <MatchLine m={i.match} /> : <p className="hint">You saved this job. It has no drafts yet.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {canPrepare && (automatic
          ? <PrepareButton foundId={i.foundId} jobId={i.jobId} title={i.title} />
          : <form action={startHandoffAction}>{ids}<SubmitButton className="btn btn-primary">Prepare Package<span className="sr-only"> for {i.title}</span></SubmitButton></form>)}
        <form action={skipMatchAction}>{ids}<SubmitButton>{i.jobId ? "Archive" : "Skip"}<span className="sr-only"> {i.title}</span></SubmitButton></form>
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="link text-sm">View posting<span className="sr-only"> for {i.title} (opens in a new tab)</span></a>}
      </div>
    </li>
  );
}

// ---------- Ready for review ----------

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const state = (r: ReadyItem) => (r.drafts ? `${many(r.drafts, "draft")} to review` : r.approved ? "Approved, ready to send" : "No drafts yet");

async function Ready({ c, profile, ready, picked, automatic }: { c: Ctx; profile: Profile | null; ready: Awaited<ReturnType<typeof listReady>>; picked: string | null; automatic: boolean }) {
  if (ready.items.length === 0) {
    return (
      <div className="card space-y-1">
        <p>Nothing to review yet.</p>
        <p className="hint">Prepare a job from <Link href="/hunt?view=matches" className="link">Today&apos;s Matches</Link> and its drafts wait here for you to check.</p>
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
        <Review key={item.job.id} c={c} profile={profile} item={item} automatic={automatic} />
      </div>
    </div>
  );
}

/** The check before applying: the drafts, the answers, then the employer's site. Job Hunter never submits anything. */
async function Review({ c, profile, item, automatic }: { c: Ctx; profile: Profile | null; item: ReadyItem; automatic: boolean }) {
  const { application: app, job } = item;
  const here = `/hunt?view=ready&job=${job.id}`;
  const [docs, answers] = await Promise.all([listDocuments(c, job.id), listAnswers(c)]);
  // The newest of each kind is the package; earlier versions stay on the job's page.
  const latest = (["cv_wording", "cover_letter"] as const).map((k) => docs.rows.find((d) => d.kind === k)).filter((d) => d !== undefined);
  const unplaced = new Map(await Promise.all(latest.filter((d) => d.kind === "cv_wording" && d.status === "approved")
    .map(async (d) => [d.id, (await cvForDocument(c, d).catch(() => null))?.cv.unplaced.length ?? 0] as const)));
  const toApprove = latest.filter((d) => d.status === "draft").length;
  const toConfirm = answers.filter((a) => a.confidence === "inferred").length;
  const left = [toApprove && `approve ${many(toApprove, "draft")}`, toConfirm && `check ${many(toConfirm, "drafted answer")}`].filter(Boolean);
  return (
    <article aria-labelledby="review-h" className="space-y-4">
      <div>
        <Link href="/hunt?view=ready" className="hint hover:underline lg:hidden">← All applications to review</Link>
        <h2 id="review-h" className="!text-xl">{job.title}</h2>
        <p className="text-muted">{job.company}{job.location ? ` · ${job.location}` : ""} · <Link href={`/jobs/${job.id}`} className="link">Job details</Link></p>
      </div>
      {bannerDue(app) && <ConfirmBanner cards={[{ ...app, job }]} back="/hunt?view=ready" />}

      <section aria-labelledby="drafts-h" className="space-y-3">
        <h3 id="drafts-h" className="font-bold">CV and cover note</h3>
        {latest.map((d) => <DocumentCard key={d.id} doc={d} jobId={job.id} currentJob={job} unplaced={unplaced.get(d.id)} back={here} />)}
        {docs.rows.length > latest.length && <p className="hint">Earlier versions are on the <Link href={`/jobs/${job.id}`} className="link">job&apos;s page</Link>.</p>}
        {latest.length === 0 && (!profile ? <p className="card hint">Approve your profile to prepare this application.</p>
          : automatic ? (
            <div className="card space-y-2">
              <p>This application has no drafts yet.</p>
              <div className="flex flex-wrap items-center gap-2"><PrepareButton foundId={null} jobId={job.id} title={job.title} /></div>
            </div>
          ) : (
            <details className="card">
              <summary className="cursor-pointer font-medium">No drafts yet. Prepare with your own AI app</summary>
              <div className="mt-3"><HandoffPanel jobId={job.id} company={job.company} facts={profile.data.facts.map((f) => ({ id: f.id, text: f.text }))} hasName={!!profile.data.full_name} back={here} next={here} /></div>
            </details>
          ))}
      </section>

      <section aria-labelledby="answers-h" className="card space-y-2">
        <h3 id="answers-h" className="font-bold">Screening questions and memory</h3>
        <p className="hint">Your saved answers, for every application. Change or add them on <Link href="/answers" className="link">Saved answers</Link>.</p>
        {answers.length > 0 ? <AnswerMemory answers={reviewOrder(answers)} /> : <p className="text-sm">No answers saved yet.</p>}
        {automatic && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">Does this employer ask other questions?</summary>
            <QuestionsForm jobId={job.id} />
          </details>
        )}
      </section>

      <section aria-labelledby="apply-h" className="card space-y-3">
        <h3 id="apply-h" className="font-bold">Apply</h3>
        {left.length > 0 && <p className="notice notice-warn">Before you apply: {left.join(" and ")}.</p>}
        <OpenEmployerSite applicationId={app.id} defaultUrl={app.employer_url ?? job.source_url ?? ""} label="Open Employer Application" />
        <form action={markAppliedAction} className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
          <input type="hidden" name="job_id" value={job.id} />
          <SubmitButton>Mark as Applied</SubmitButton>
          <span className="hint">Once you have submitted it yourself. Moves it to Applied on Track.</span>
        </form>
      </section>
    </article>
  );
}

// ---------- Pipeline ----------

function PipelineCounts({ ready, applied, interviewing }: { ready: number; applied: number; interviewing: number }) {
  const rows = [
    { label: "Ready for review", n: ready, href: "/hunt?view=ready", col: "preparing" },
    { label: "Applied", n: applied, href: "/track", col: "applied" },
    { label: "Interviewing", n: interviewing, href: "/track?stage=interviewing", col: "interviewing" },
  ];
  return (
    <div className="space-y-3 max-w-xl">
      <ul className="card !py-1 divide-y divide-[var(--line)]">
        {rows.map((r) => (
          <li key={r.label} data-col={r.col}>
            <Link href={r.href} className="flex items-center gap-2.5 py-3 hover:underline">
              <span className="tone-dot" aria-hidden="true" /><span className="mr-auto">{r.label}</span><strong className="tabular-nums">{r.n}</strong>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/track" className="btn">Open Track</Link>
    </div>
  );
}
