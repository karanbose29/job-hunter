import Link from "next/link";
import { redirect } from "next/navigation";
import { ConfirmBanner } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { SortSelect } from "@/components/track/SortSelect";
import { TrackBoard, type CardData, type ColumnData } from "@/components/track/TrackBoard";
import { requireUser } from "@/lib/auth";
import {
  bannerDue, columnOf, COLUMN_LABEL, COLUMNS, followUpStatus, isQuiet, listAwaitingConfirmation, listBoard, listFollowUpDates, listStage,
  needsConfirmation, SORTS, type BoardCard, type Column, type FollowUpDate, type Sort,
} from "@/lib/services/applications";
import { todayInIndia } from "@/lib/dates";
import { countOpenTasks } from "@/lib/services/crm";
import { getAccount, getProfileState, trialEndsAt } from "@/lib/services/profile";
import { sourcesEnabled } from "@/lib/services/sources";
import { TutorialButton } from "@/components/TutorialButton";

const EMPTY: Record<Column, string> = {
  saved: "No saved jobs.",
  preparing: "Nothing in progress.",
  applied: "No applications waiting.",
  followup: "Nothing to chase yet. Cards arrive here 7 days after you apply, or on the date you choose. To move one here now, drag it, or choose Follow up in its menu.",
  interviewing: "No interviews yet.",
  offer: "No offers yet.",
  on_hold: "No one has gone quiet.",
};
const DAY = 864e5;
const fmt = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** Earlier follow-up dates shown on a card; the job page lists them all. */
const EARLIER_SHOWN = 3;

/** What the board needs to show a card, worked out on the server. */
function toCard(c: BoardCard, now: Date, dates: FollowUpDate[] = []): CardData {
  const column = columnOf(c, now) as Column;
  const today = now.toISOString().slice(0, 10);
  const latest = [...(c.job.assessments ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return {
    id: c.id, jobId: c.job.id, title: c.job.title, company: c.job.company, location: c.job.location,
    stage: c.stage as CardData["stage"], column,
    nextAction: c.next_action, nextDue: c.next_action_due, overdue: !!c.next_action_due && c.next_action_due < today,
    round: c.interview_round, appliedAt: c.applied_at, followedUpAt: c.followed_up_at,
    daysSinceFollowUpClock: column === "followup" ? Math.floor((now.getTime() - new Date(c.follow_up_from).getTime()) / DAY) : null,
    followUpDue: c.stage === "applied" ? c.follow_up_due_on : null,
    followUpChosen: c.stage === "applied" && !!c.follow_up_chosen_on,
    earlierFollowUps: (() => {
      const earlier = dates.filter((d) => d.ended_at);
      return { shown: earlier.slice(0, EARLIER_SHOWN).map((d) => ({ due: d.due_on, status: followUpStatus(d, todayInIndia(now)) })), more: Math.max(0, earlier.length - EARLIER_SHOWN) };
    })(),
    quietDays: isQuiet(c, now) ? Math.floor((now.getTime() - new Date(c.updated_at).getTime()) / DAY) : null,
    fit: latest && latest.result.requirements_found > 0 ? { have: latest.result.strengths.length, of: latest.result.requirements_found } : null,
    docsToReview: (c.job.document_versions ?? []).filter((d) => d.status === "draft").length,
    needsConfirm: needsConfirmation(c) && !bannerDue(c),
    confirmed: c.applied_provenance === "candidate_confirmed",
  };
}

export default async function TrackPage({ searchParams }: PageProps<"/track">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const now = new Date();
  const sort: Sort = typeof sp.sort === "string" && sp.sort in SORTS ? (sp.sort as Sort) : "due";
  if (sp.view === "archive") redirect("/track/closed"); // its address until December 2026
  const stageParam = typeof sp.stage === "string" ? sp.stage : null;

  // "See all" for one column: every card in it, a page at a time.
  if (stageParam && (COLUMNS as readonly string[]).includes(stageParam)) {
    const col = stageParam as Column;
    const list = await listStage(ctx, col, sp.page, sp.page_dir, now);
    return (
      <section className="track-page space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto">{COLUMN_LABEL[col]} <span className="hint">({list.total})</span></h1>
          <Link href="/track" className="btn">Back to Track</Link>
        </div>
        <Flash ok={sp.ok} err={sp.err} />
        <p className="hint">Most recently updated first. Open a job to move it or change its details.</p>
        <Rows rows={list.rows} now={now} />
        <Pager path="/track" param="page" older={list.older} newer={list.newer} current={sp} label={COLUMN_LABEL[col]} />
      </section>
    );
  }

  const [{ approved, draft }, board, pending, account, tasks] = await Promise.all([
    getProfileState(ctx), listBoard(ctx, sort, now), listAwaitingConfirmation(ctx), getAccount(ctx), countOpenTasks(ctx),
  ]);
  const active = board.columns.reduce((n, c) => n + c.total, 0);
  // Follow-up dates for the cards that have one now; others show none.
  const dates = await listFollowUpDates(ctx, board.columns.filter((c) => c.column === "applied" || c.column === "followup").flatMap((c) => c.cards.map((x) => x.id)));
  if (!approved && !draft && active + board.closedTotal === 0) redirect("/profile");
  const ends = trialEndsAt(account?.trial_started_at ?? null);
  const empty = active + board.closedTotal === 0;

  return (
    <section className={`track-page ${empty ? "" : "track-fit"}`}>
      <div className="track-bar">
        <div className="page-title"><h1>Track</h1><TutorialButton page="track" /></div>
        {tasks > 0 && <Link href="/tasks" className="link text-sm">{tasks} open {tasks === 1 ? "task" : "tasks"}</Link>}
        <div className="track-end">
          {ends && <span className="hint">Free period ends {ends.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</span>}
          {!empty && <SortSelect value={sort} options={SORTS} />}
          {!empty && <Link href="/jobs/new" className="btn btn-primary">Add a job</Link>}
        </div>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {!approved && (
        <p className="notice notice-warn mb-4">
          Approve your <Link href="/profile" className="link">profile</Link> to check fit and prepare applications. Tracking works without it.
        </p>
      )}
      <ConfirmBanner cards={pending} back="/track" />
      {empty ? (
        <div className="card text-center py-10 space-y-3">
          <p>No applications yet.</p>
          {sourcesEnabled() ? (
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/sources" className="btn btn-primary">See jobs matched to you</Link>
              <Link href="/jobs/new" className="btn">Add a job yourself</Link>
            </div>
          ) : (
            <Link href="/jobs/new" className="btn btn-primary">Add your first job</Link>
          )}
        </div>
      ) : (
        <TrackBoard today={todayInIndia(now)} columns={board.columns.map((c): ColumnData => ({
          column: c.column, label: COLUMN_LABEL[c.column], empty: EMPTY[c.column], total: c.total, cards: c.cards.map((x) => toCard(x, now, dates.get(x.id))),
        }))} />
      )}
    </section>
  );
}

function Rows({ rows, now }: { rows: BoardCard[]; now: Date }) {
  if (rows.length === 0) return <p className="card">Nothing here.</p>;
  const today = now.toISOString().slice(0, 10);
  return (
    <table className="track-table">
      <caption className="sr-only">Applications</caption>
      <thead><tr><th scope="col">Role</th><th scope="col">Stage</th><th scope="col">Next action</th><th scope="col">Last change</th></tr></thead>
      <tbody>
        {rows.map((c) => {
          const col = columnOf(c, now) as Column;
          const overdue = !!c.next_action_due && c.next_action_due < today;
          return (
            <tr key={c.id}>
              <td><Link href={`/jobs/${c.job.id}`} className="font-semibold hover:underline">{c.job.title}</Link><br /><span className="hint">{c.job.company}{c.job.location ? ` · ${c.job.location}` : ""}</span></td>
              <td data-l="Stage" data-col={col}>{COLUMN_LABEL[col]}{c.stage === "interviewing" && c.interview_round ? ` · ${c.interview_round}` : ""}</td>
              <td data-l="Next" className={overdue ? "text-bad" : ""}>{c.next_action ? `${c.next_action}${c.next_action_due ? `, ${overdue ? "overdue since" : "by"} ${fmt(c.next_action_due)}` : ""}` : <span className="hint">None</span>}</td>
              <td data-l="Last change">{fmt(c.updated_at)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
