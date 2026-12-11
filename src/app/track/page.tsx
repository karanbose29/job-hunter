import Link from "next/link";
import { redirect } from "next/navigation";
import { ConfirmBanner, ConfirmSubmitted } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { StageForm } from "@/components/StageForm";
import { requireUser } from "@/lib/auth";
import { Pager } from "@/components/Pager";
import { bannerDue, listAwaitingConfirmation, listBoard, listStage, needsConfirmation, type BoardCard } from "@/lib/services/applications";
import { getAccount, getProfileState, trialEndsAt } from "@/lib/services/profile";
import { STAGE_LABEL, STAGES, type Stage } from "@/lib/services/types";

function Card({ c, today, back }: { c: BoardCard; today: string; back: string }) {
  const overdue = c.next_action_due && c.next_action_due < today;
  return (
    <article className="card p-3 space-y-2 text-sm">
      <Link href={`/jobs/${c.job.id}`} className="font-semibold hover:underline block">{c.job.title}</Link>
      <p className="hint">{c.job.company}{c.job.location ? ` · ${c.job.location}` : ""}</p>
      {c.closed_reason && <p className="hint">Closed: {c.closed_reason}</p>}
      {c.applied_provenance === "candidate_confirmed" && <span className="pill">Submission confirmed by you</span>}
      {needsConfirmation(c) && !bannerDue(c) && <ConfirmSubmitted applicationId={c.id} back={back} compact />}
      {c.next_action && (
        <p className={overdue ? "text-bad" : ""}>Next: {c.next_action}{c.next_action_due ? ` (by ${c.next_action_due})` : ""}</p>
      )}
      <StageForm applicationId={c.id} stage={c.stage} back={back} />
    </article>
  );
}

export default async function TrackPage({ searchParams }: PageProps<"/track">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const today = new Date().toISOString().slice(0, 10);
  const stage = typeof sp.stage === "string" && (STAGES as readonly string[]).includes(sp.stage) ? (sp.stage as Stage) : null;

  if (stage) {
    const list = await listStage(ctx, stage, sp.page, sp.page_dir);
    const back = `/track?stage=${stage}`;
    return (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto">{STAGE_LABEL[stage]} <span className="hint">({list.total})</span></h1>
          <Link href="/track" className="btn">Back to board</Link>
        </div>
        <Flash ok={sp.ok} err={sp.err} />
        <p className="hint">Most recently updated first.</p>
        {list.rows.length === 0 ? <p className="card">Nothing here.</p> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.rows.map((c) => <Card key={c.id} c={c} today={today} back={back} />)}
          </div>
        )}
        <Pager path="/track" param="page" older={list.older} newer={list.newer} current={sp} label={STAGE_LABEL[stage]} />
      </section>
    );
  }

  const [{ approved, draft }, board, pending, account] = await Promise.all([getProfileState(ctx), listBoard(ctx), listAwaitingConfirmation(ctx), getAccount(ctx)]);
  const totalCards = board.columns.reduce((n, c) => n + c.total, 0) + board.closedTotal;
  if (!approved && !draft && totalCards === 0) redirect("/profile");
  const ends = trialEndsAt(account?.trial_started_at ?? null);

  return (
    <section>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h1 className="mr-auto">Track</h1>
        {ends && <span className="hint">Free period ends {ends.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</span>}
        <Link href="/jobs/new" className="btn btn-primary">Add a job</Link>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {!approved && (
        <p className="notice notice-warn mb-4">
          Approve your <Link href="/profile" className="link">profile</Link> to check fit and prepare applications. Tracking works without it.
        </p>
      )}
      <ConfirmBanner cards={pending} back="/track" />
      {totalCards === 0 ? (
        <div className="card text-center py-10 space-y-3">
          <p>No applications yet.</p>
          <Link href="/jobs/new" className="btn btn-primary">Add your first job</Link>
        </div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
            {board.columns.map((col) => (
              <section key={col.stage} aria-labelledby={`col-${col.stage}`} className="bg-soft rounded-lg p-2 space-y-2 min-h-24">
                <h2 id={`col-${col.stage}`} className="text-sm px-1">
                  <Link href={`/track?stage=${col.stage}`} className="hover:underline">{STAGE_LABEL[col.stage]}</Link> <span className="hint">({col.total})</span>
                </h2>
                {col.cards.map((c) => <Card key={c.id} c={c} today={today} back="/track" />)}
                {col.total > col.cards.length && (
                  <Link href={`/track?stage=${col.stage}`} className="btn w-full text-sm">See all {col.total}</Link>
                )}
              </section>
            ))}
          </div>
          <p className="mt-4"><Link href="/track?stage=closed" className="link">Closed applications ({board.closedTotal})</Link></p>
        </>
      )}
    </section>
  );
}
