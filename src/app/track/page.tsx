import Link from "next/link";
import { redirect } from "next/navigation";
import { ConfirmBanner } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { SortSelect } from "@/components/track/SortSelect";
import { TrackBoard, type CardData, type ColumnData } from "@/components/track/TrackBoard";
import { requireUser } from "@/lib/auth";
import {
  bannerDue, columnOf, COLUMN_LABEL, COLUMNS, isQuiet, listActive, listAwaitingConfirmation, listBoard, listStage, needsConfirmation,
  SORTS, type BoardCard, type Column, type Sort,
} from "@/lib/services/applications";
import { getAccount, getProfileState, trialEndsAt } from "@/lib/services/profile";
import { sourcesEnabled } from "@/lib/services/sources";
import { OUTCOME_LABEL } from "@/lib/services/types";
import { reopenAction } from "./actions";

const HINT: Record<Column, string> = {
  saved: "Jobs you added and have not started",
  preparing: "Getting your CV and cover letter ready to send",
  applied: "Waiting for a reply",
  followup: "No reply 7 days after applying. Cards arrive here by themselves",
  interviewing: "Screens, assignments and rounds",
  offer: "Offers and negotiation",
  on_hold: "No reply for a long time. Suggested after 30 quiet days",
};
const DAY = 864e5;
const fmt = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** What the board needs to show a card, worked out on the server. */
function toCard(c: BoardCard, now: Date): CardData {
  const column = columnOf(c, now) as Column;
  const today = now.toISOString().slice(0, 10);
  const latest = [...(c.job.assessments ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return {
    id: c.id, jobId: c.job.id, title: c.job.title, company: c.job.company, location: c.job.location,
    stage: c.stage as CardData["stage"], column,
    nextAction: c.next_action, nextDue: c.next_action_due, overdue: !!c.next_action_due && c.next_action_due < today,
    round: c.interview_round, appliedAt: c.applied_at, followedUpAt: c.followed_up_at,
    daysSinceFollowUpClock: column === "followup" ? Math.floor((now.getTime() - new Date(c.follow_up_from).getTime()) / DAY) : null,
    quietDays: isQuiet(c, now) ? Math.floor((now.getTime() - new Date(c.updated_at).getTime()) / DAY) : null,
    fit: latest && latest.result.requirements_found > 0 ? { have: latest.result.strengths.length, of: latest.result.requirements_found } : null,
    docsToReview: (c.job.document_versions ?? []).filter((d) => d.status === "draft").length,
    needsConfirm: needsConfirmation(c) && !bannerDue(c),
    confirmed: c.applied_provenance === "candidate_confirmed",
  };
}

function ViewSwitch({ view, sort }: { view: string; sort: Sort }) {
  const views = [["board", "Board"], ["list", "List"], ["archive", "Archive"]] as const;
  return (
    <nav aria-label="Track views" className="inline-flex border border-border rounded-lg p-0.5 bg-surface">
      {views.map(([v, label]) => (
        <Link key={v} href={`/track?view=${v}${sort !== "due" ? `&sort=${sort}` : ""}`} aria-current={view === v ? "page" : undefined}
          className={`px-3 py-1.5 rounded-md text-sm min-h-8 ${view === v ? "bg-soft font-semibold" : "text-muted hover:text-foreground"}`}>{label}</Link>
      ))}
    </nav>
  );
}

export default async function TrackPage({ searchParams }: PageProps<"/track">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const now = new Date();
  const sort: Sort = typeof sp.sort === "string" && sp.sort in SORTS ? (sp.sort as Sort) : "due";
  const view = sp.view === "list" || sp.view === "archive" ? sp.view : "board";
  const stageParam = typeof sp.stage === "string" ? sp.stage : null;

  // "See all" for one column: every card in it, a page at a time.
  if (stageParam && (COLUMNS as readonly string[]).includes(stageParam)) {
    const col = stageParam as Column;
    const list = await listStage(ctx, col, sp.page, sp.page_dir, now);
    return (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto">{COLUMN_LABEL[col]} <span className="hint">({list.total})</span></h1>
          <Link href="/track" className="btn">Back to board</Link>
        </div>
        <Flash ok={sp.ok} err={sp.err} />
        <p className="hint">Most recently updated first. Open a job to move it or change its details.</p>
        <Rows rows={list.rows} now={now} />
        <Pager path="/track" param="page" older={list.older} newer={list.newer} current={sp} label={COLUMN_LABEL[col]} />
      </section>
    );
  }

  const [{ approved, draft }, board, pending, account] = await Promise.all([
    getProfileState(ctx), listBoard(ctx, sort, now), listAwaitingConfirmation(ctx), getAccount(ctx),
  ]);
  const active = board.columns.reduce((n, c) => n + c.total, 0);
  if (!approved && !draft && active + board.closedTotal === 0) redirect("/profile");
  const ends = trialEndsAt(account?.trial_started_at ?? null);

  return (
    <section>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 mb-3">
        <h1 className="mr-1">Track</h1>
        <ViewSwitch view={view} sort={sort} />
        <span className="text-sm text-muted">{view === "archive" ? `${board.closedTotal} closed` : `${active} active`}</span>
        <div className="flex flex-wrap items-center gap-3 ml-auto">
          {ends && <span className="hint">Free period ends {ends.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</span>}
          {view !== "archive" && <SortSelect value={sort} options={SORTS} />}
          <Link href="/jobs/new" className="btn btn-primary">Add a job</Link>
        </div>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {!approved && (
        <p className="notice notice-warn mb-4">
          Approve your <Link href="/profile" className="link">profile</Link> to check fit and prepare applications. Tracking works without it.
        </p>
      )}
      <ConfirmBanner cards={pending} back={`/track${view !== "board" ? `?view=${view}` : ""}`} />
      {active + board.closedTotal === 0 ? (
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
      ) : view === "board" ? (
        <TrackBoard columns={board.columns.map((c): ColumnData => ({
          column: c.column, label: COLUMN_LABEL[c.column], hint: HINT[c.column], total: c.total, cards: c.cards.map((x) => toCard(x, now)),
        }))} />
      ) : view === "list" ? (
        <ListView ctx={ctx} sort={sort} now={now} />
      ) : (
        <Archive ctx={ctx} sp={sp} />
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
              <td data-l="Stage" data-col={col}><span className="tone-dot mr-1.5" aria-hidden="true" />{COLUMN_LABEL[col]}{c.stage === "interviewing" && c.interview_round ? ` · ${c.interview_round}` : ""}</td>
              <td data-l="Next" className={overdue ? "text-bad" : ""}>{c.next_action ? `${c.next_action}${c.next_action_due ? `, ${overdue ? "overdue since" : "by"} ${fmt(c.next_action_due)}` : ""}` : <span className="hint">None</span>}</td>
              <td data-l="Last change">{fmt(c.updated_at)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

async function ListView({ ctx, sort, now }: { ctx: Parameters<typeof listActive>[0]; sort: Sort; now: Date }) {
  const { rows, total } = await listActive(ctx, sort);
  return (
    <>
      <Rows rows={rows} now={now} />
      {total > rows.length && <p className="hint mt-3">Showing the first {rows.length} of {total}. Use the board&apos;s &quot;See all&quot; for the rest of a stage.</p>}
    </>
  );
}

async function Archive({ ctx, sp }: { ctx: Parameters<typeof listStage>[0]; sp: Record<string, string | string[] | undefined> }) {
  const list = await listStage(ctx, "closed", sp.page, sp.page_dir);
  if (list.total === 0) return <p className="card">Nothing closed yet. Closed applications are kept here, out of the board.</p>;
  return (
    <>
      <p className="hint mb-2.5">Closed applications are kept here, out of the board. Reopen one if it comes back to life.</p>
      <table className="track-table">
        <caption className="sr-only">Closed applications</caption>
        <thead><tr><th scope="col">Role</th><th scope="col">Outcome</th><th scope="col">Note</th><th scope="col">Closed</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {list.rows.map((c) => (
            <tr key={c.id}>
              <td><Link href={`/jobs/${c.job.id}`} className="font-semibold hover:underline">{c.job.title}</Link><br /><span className="hint">{c.job.company}</span></td>
              <td data-l="Outcome">{c.close_outcome
                ? <span className={`tag ${c.close_outcome === "accepted" ? "tag-ok" : c.close_outcome === "rejected" ? "tag-bad" : ""}`}>{OUTCOME_LABEL[c.close_outcome]}</span>
                : <span className="hint">Not recorded</span>}</td>
              <td data-l="Note">{c.closed_reason ?? <span className="hint">None</span>}</td>
              <td data-l="Closed">{fmt(c.stage_changed_at)}</td>
              <td>
                <form action={reopenAction}>
                  <input type="hidden" name="application_id" value={c.id} />
                  <input type="hidden" name="back" value="/track?view=archive" />
                  <button className="btn text-sm" aria-label={`Reopen ${c.job.title}, ${c.job.company}`}>Reopen</button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager path="/track" param="page" older={list.older} newer={list.newer} current={sp} label="Archive" />
    </>
  );
}
