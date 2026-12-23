import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ConfirmBanner } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { ReferralBadge } from "@/components/contacts/ReferralBadge";
import { hostedEnabled } from "@/lib/ai/hosted";
import { requireUser } from "@/lib/auth";
import { todayInIndia } from "@/lib/dates";
import { draftRows, inShow, mergeSteps, readShow, shortcuts, type Suggestion } from "@/lib/assistant";
import { rowDrafts } from "@/lib/services/prep";
import { pickFacts } from "@/lib/prep/drafts";
import { isReferralUndo } from "@/lib/services/referral-asks";
import { nextSteps } from "@/lib/next-steps";
import { AttentionList, Shortcuts, SummaryTiles } from "@/components/assistant/Briefing";
import { WatchlistCard } from "@/components/assistant/WatchlistCard";
import { hasOpenMatches, interviewsThisWeek, listWatchlist, loadSuggestions, newPriorityRoles } from "@/lib/services/assistant";
import { byokEnabled, listAiConnections } from "@/lib/services/ai-connections";
import { COLUMN_LABEL, listAwaitingConfirmation, listBoard } from "@/lib/services/applications";
import { openTasks } from "@/lib/services/crm";
import { freshen } from "@/lib/services/freshen";
import { FULL_RUN, getAgentQuota, getHostedQuota, pickEngine } from "@/lib/services/hunt";
import { extraRunsText, runsNum } from "@/lib/credits";
import { listQueue } from "@/lib/services/hunt-page";
import { getProfileState } from "@/lib/services/profile";
import { contactsAt } from "@/lib/services/referrals";
import { sourcesEnabled } from "@/lib/services/sources";
import type { Ctx } from "@/lib/services/types";
import { TutorialButton } from "@/components/TutorialButton";

export const metadata = { title: "Dashboard · Job Hunter" };
// See freshen(): reading companies runs after the page is sent, within this limit.
export const maxDuration = 60;

type Profile = NonNullable<Awaited<ReturnType<typeof getProfileState>>["approved"]>;
const STEPS_SHOWN = 12, MATCHES_SHOWN = 3;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

/** Home for a signed-in candidate: what to do next, the best matches, and where every application stands. */
export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const c = { supabase, userId: user.id };
  const byok = byokEnabled();
  const [{ approved: profile, draft }, board, tasks, pending, connections, ownQuota, hostedQuota] = await Promise.all([
    getProfileState(c), listBoard(c), openTasks(c), listAwaitingConfirmation(c), byok ? listAiConnections(c) : [], getAgentQuota(c), hostedEnabled().then((on) => (on ? getHostedQuota(c) : null)),
  ]);
  const active = board.columns.reduce((n, x) => n + x.total, 0);
  if (!profile && !draft && active + board.closedTotal === 0) redirect("/profile");

  // Suggestions and the watchlist are a convenience: if they cannot be read, the page shows without them.
  const [suggested, watchlist, newRoles, anyMatch] = await Promise.all([
    loadSuggestions(c, board, profile?.id ?? null).catch((e) => { console.error("[assistant]", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return [] as Suggestion[]; }),
    listWatchlist(c).catch(() => null),
    newPriorityRoles(c, profile?.id ?? null).catch(() => 0),
    hasOpenMatches(c, profile?.id ?? null).catch(() => false),
  ]);
  const total = (col: string) => board.columns.find((x) => x.column === col)?.total ?? 0;
  const tiles = [
    { label: "New priority roles", count: newRoles, href: "/hunt" },
    { label: "Ready to send", count: total("preparing"), href: "/track?stage=preparing" },
    { label: "Follow-ups due", count: total("followup"), href: "/track?stage=followup" },
    { label: "Interviews this week", count: interviewsThisWeek(board), href: "/track?stage=interviewing" },
  ];
  // Messages from a choice about a suggestion show in the list, next to Undo; others at the top.
  const inList = one(sp.at) === "list" && !one(sp.err);
  const steps = mergeSteps(nextSteps(board.columns, tasks, todayInIndia()), suggested);
  const show = readShow(one(sp.show));
  const chips = shortcuts(steps, anyMatch, STEPS_SHOWN);
  // Drafts for the rows on screen. Without them, those rows link to the job page as before.
  const drafts = await rowDrafts(c, draftRows(steps.filter((s) => inShow(s, show)).slice(0, STEPS_SHOWN)))
    .catch((e) => { console.error("[drafts]", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return {}; });
  const engine = pickEngine(connections, hostedQuota !== null);
  const quota = engine?.kind === "hosted" ? hostedQuota! : ownQuota;
  const first = profile?.data.full_name.trim().split(/\s+/)[0];
  const stages = board.columns.filter((x) => x.column !== "on_hold" || x.total > 0);

  return (
    <section className="space-y-5">
      <div>
        <div className="page-title"><h1>{first ? `Hello, ${first}` : "Dashboard"}</h1><TutorialButton page="dashboard" /></div>
        <p className="hint mt-1">{new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" })}</p>
      </div>
      <Shortcuts items={chips} />
      {!inList && <Flash ok={sp.ok} err={sp.err} />}
      {!profile && (
        <div className="notice notice-warn flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="flex-1 min-w-52">Check and approve your profile to see matches and prepare applications.</p>
          <Link href="/profile" className="btn btn-primary">Open your profile</Link>
        </div>
      )}
      <ConfirmBanner cards={pending} back="/dashboard" />
      {active > 0 && <SummaryTiles tiles={tiles} />}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem] items-start">
        <div className="space-y-5 min-w-0">
          {(steps.length > 0 || active > 0) && (
            <AttentionList steps={steps} show={show} drafts={drafts} open={one(sp.open)} askProfile={profile && { full_name: profile.data.full_name, phone: profile.data.phone, facts: pickFacts(profile.data) }}
              unask={inList && isReferralUndo(one(sp.unask)) ? one(sp.unask) : null} ok={inList ? one(sp.ok) : null} undo={inList ? one(sp.undo) : null} max={STEPS_SHOWN} primary={!!profile} />
          )}
          {profile && (
            <section aria-labelledby="matches-h" className="card">
              <Suspense fallback={<><h2 id="matches-h">Your best matches</h2><p className="hint mt-1" role="status">Checking for new matches…</p></>}>
                <Matches c={c} profile={profile} main={steps.length === 0} />
              </Suspense>
            </section>
          )}
        </div>

        <aside className="space-y-5">
          {active > 0 && (
            <section aria-labelledby="stages-h-phone" className="card space-y-1 lg:hidden">
              <h2 id="stages-h-phone">Your applications</h2>
              <p className="text-sm">{stages.map((x, n) => <span key={x.column}>{n > 0 && " · "}<Link href={`/track?stage=${x.column}`} className="whitespace-nowrap hover:underline">{COLUMN_LABEL[x.column]} <span className="font-semibold tabular-nums">{x.total}</span></Link></span>)}</p>
            </section>
          )}
          <section aria-labelledby="stages-h" className={`card ${active > 0 ? "hidden lg:block" : ""}`}>
            <h2 id="stages-h">Your applications</h2>
            {active === 0 ? <p className="hint mt-1">None yet. Prepare a match, or <Link href="/jobs/new" className="link">add a job yourself</Link>.</p> : (
              <ul className="mt-1 divide-y divide-[var(--line)]">
                {stages.map((x) => (
                  <li key={x.column}>
                    <Link href={`/track?stage=${x.column}`} className="flex items-center min-h-10 hover:underline">
                      <span className="mr-auto">{COLUMN_LABEL[x.column]}</span>
                      <span className={x.total > 0 ? "font-semibold tabular-nums" : "hint tabular-nums"}>{x.total}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {watchlist && <WatchlistCard list={watchlist} back="/dashboard" />}
          {(engine || byok) && (
            <section aria-labelledby="runs-h" className="card space-y-1">
              <h2 id="runs-h">AI runs</h2>
              {engine ? (
                <>
                  <p><strong>{runsNum(hostedQuota && engine.kind === "hosted" ? hostedQuota.monthly : quota.remaining)} of {quota.cap}</strong> left this month{hostedQuota && engine.kind === "hosted" ? extraRunsText(hostedQuota) : ""}</p>
                  <p className="hint">{engine.kind === "hosted" ? "Free, on Job Hunter's AI." : "On your own AI key, billed by your provider."} Preparing one job uses one run.{quota.remaining < FULL_RUN && ` They reset on ${new Date(quota.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "UTC" })}.`}</p>
                </>
              ) : <p className="hint"><Link href="/account#ai-engine" className="link">Connect an AI key</Link> to prepare applications automatically.</p>}
            </section>
          )}
        </aside>
      </div>
    </section>
  );
}

/** The top of Hunt's list. It waits for a candidate's first postings, so the rest of the page goes ahead without it. */
async function Matches({ c, profile, main }: { c: Ctx; profile: Profile; main: boolean }) {
  if (sourcesEnabled()) await freshen(c, profile);
  const queue = await listQueue(c, profile.id);
  const top = queue.items.filter((i) => i.foundId).slice(0, MATCHES_SHOWN);
  const known = await contactsAt(c, top.map((i) => i.company));
  return (
    <>
      <h2 id="matches-h">Your best matches</h2>
      {top.length === 0 ? (
        <p className="hint mt-1">No matches are waiting. {sourcesEnabled() && "New ones arrive every morning. "}You can widen your roles and places on your <Link href="/profile" className="link">profile</Link>.</p>
      ) : (
        <>
          <ul className="divide-y divide-[var(--line)] mt-1">
            {top.map((i) => (
              <li key={i.foundId} className="py-2.5 space-y-1">
                <p className="font-medium break-words"><Link href={`/hunt#match-${i.foundId}`} className="hover:underline">{i.title}</Link></p>
                <p className="hint">{i.company}{i.location ? ` · ${i.location}` : ""}{i.match?.skills?.length ? ` · matches ${i.match.skills.slice(0, 3).join(", ")}` : ""}</p>
                <ReferralBadge company={i.company} known={known} />
              </li>
            ))}
          </ul>
          <Link href="/hunt" className={`btn mt-2 ${main ? "btn-primary" : ""}`}>{queue.matches > top.length ? `See all ${queue.matches} matches` : "Prepare them on Hunt"}</Link>
        </>
      )}
    </>
  );
}
