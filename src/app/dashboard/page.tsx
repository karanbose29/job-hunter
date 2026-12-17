import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ConfirmBanner } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { ReferralBadge } from "@/components/contacts/ReferralBadge";
import { hostedEnabled } from "@/lib/ai/hosted";
import { requireUser } from "@/lib/auth";
import { todayInIndia } from "@/lib/dates";
import { mergeSteps, type Suggestion } from "@/lib/assistant";
import { nextSteps } from "@/lib/next-steps";
import { SuggestionControls } from "@/components/assistant/SuggestionControls";
import { WatchlistCard } from "@/components/assistant/WatchlistCard";
import { listWatchlist, loadSuggestions } from "@/lib/services/assistant";
import { byokEnabled, listAiConnections } from "@/lib/services/ai-connections";
import { COLUMN_LABEL, listAwaitingConfirmation, listBoard } from "@/lib/services/applications";
import { openTasks } from "@/lib/services/crm";
import { freshen } from "@/lib/services/freshen";
import { FULL_RUN, getAgentQuota, getHostedQuota, pickEngine } from "@/lib/services/hunt";
import { listQueue } from "@/lib/services/hunt-page";
import { getProfileState } from "@/lib/services/profile";
import { contactsAt } from "@/lib/services/referrals";
import { sourcesEnabled } from "@/lib/services/sources";
import type { Ctx } from "@/lib/services/types";

export const metadata = { title: "Dashboard · Job Hunter" };
// See freshen(): reading companies runs after the page is sent, within this limit.
export const maxDuration = 60;

type Profile = NonNullable<Awaited<ReturnType<typeof getProfileState>>["approved"]>;
const STEPS_SHOWN = 6, MATCHES_SHOWN = 3;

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
  const [suggested, watchlist] = await Promise.all([
    loadSuggestions(c, board, profile?.id ?? null).catch((e) => { console.error("[assistant]", e instanceof Error ? e.message.slice(0, 200) : "unknown"); return [] as Suggestion[]; }),
    listWatchlist(c).catch(() => null),
  ]);
  const steps = mergeSteps(nextSteps(board.columns, tasks, todayInIndia()), suggested);
  const engine = pickEngine(connections, hostedQuota !== null);
  const quota = engine?.kind === "hosted" ? hostedQuota! : ownQuota;
  const first = profile?.data.full_name.trim().split(/\s+/)[0];
  const stages = board.columns.filter((x) => x.column !== "on_hold" || x.total > 0);

  return (
    <section className="space-y-5">
      <h1>{first ? `Hello, ${first}` : "Dashboard"}</h1>
      <Flash ok={sp.ok} err={sp.err} />
      {!profile && (
        <div className="notice notice-warn flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="flex-1 min-w-52">Check and approve your profile to see matches and prepare applications.</p>
          <Link href="/profile" className="btn btn-primary">Open your profile</Link>
        </div>
      )}
      <ConfirmBanner cards={pending} back="/dashboard" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem] items-start">
        <div className="space-y-5 min-w-0">
          {(steps.length > 0 || active > 0) && (
            <section aria-labelledby="next-h" className="card">
              <h2 id="next-h">What to do next</h2>
              {steps.length === 0 ? <p className="hint mt-1">You are up to date. Nothing is due today.</p> : (
                <ul className="divide-y divide-[var(--line)] mt-1">
                  {steps.slice(0, STEPS_SHOWN).map((s, n) => (
                    <li key={s.id} className="flex items-start gap-3 py-2.5">
                      <div className="flex-1 min-w-0 space-y-1">
                        <p className="font-medium break-words">{s.what}</p>
                        <p className="hint break-words">{s.overdue && <span className="text-bad">Overdue · </span>}{s.about}</p>
                        {"key" in s && <p className="text-sm text-secondary break-words">{s.reason}</p>}
                        {"key" in s && <SuggestionControls s={s} back="/dashboard" />}
                      </div>
                      <Link href={s.href} className={`btn shrink-0 self-start ${n === 0 && profile ? "btn-primary" : ""}`}>{s.action}<span className="sr-only">: {s.what}, {s.about}</span></Link>
                    </li>
                  ))}
                </ul>
              )}
              {steps.length > STEPS_SHOWN && <p className="hint mt-2">And {steps.length - STEPS_SHOWN} more on <Link href="/track" className="link">Track</Link>.</p>}
            </section>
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
          <section aria-labelledby="stages-h" className="card">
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
          {(engine || byok) && (
            <section aria-labelledby="runs-h" className="card space-y-1">
              <h2 id="runs-h">AI runs</h2>
              {engine ? (
                <>
                  <p><strong>{quota.remaining} of {quota.cap}</strong> left this month</p>
                  <p className="hint">{engine.kind === "hosted" ? "Free, on Job Hunter's AI." : "On your own AI key, billed by your provider."} Preparing one job uses one run.{quota.remaining < FULL_RUN && ` They reset on ${new Date(quota.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "UTC" })}.`}</p>
                </>
              ) : <p className="hint"><Link href="/account#ai-engine" className="link">Connect an AI key</Link> to prepare applications automatically.</p>}
            </section>
          )}
          {watchlist && <WatchlistCard list={watchlist} back="/dashboard" />}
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
