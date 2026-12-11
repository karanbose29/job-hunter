import Link from "next/link";
import { redirect } from "next/navigation";
import { ConfirmBanner } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { StageForm } from "@/components/StageForm";
import { requireUser } from "@/lib/auth";
import { listBoard } from "@/lib/services/applications";
import { getAccount, getProfileState, trialEndsAt } from "@/lib/services/profile";
import { STAGE_LABEL, STAGES } from "@/lib/services/types";

export default async function TrackPage({ searchParams }: PageProps<"/track">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const [{ approved, draft }, board, account] = await Promise.all([getProfileState(ctx), listBoard(ctx), getAccount(ctx)]);
  const cards = board.cards;
  if (!approved && !draft && cards.length === 0) redirect("/profile");
  const pending = cards.filter((c) => c.awaiting_confirmation);
  const ends = trialEndsAt(account?.trial_started_at ?? null);
  const today = new Date().toISOString().slice(0, 10);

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
      {board.total > cards.length && (
        <p className="notice notice-warn mb-4">Showing your {cards.length} most recently updated applications out of {board.total}. Close or delete old ones to see the rest.</p>
      )}
      {cards.length === 0 ? (
        <div className="card text-center py-10 space-y-3">
          <p>No applications yet.</p>
          <Link href="/jobs/new" className="btn btn-primary">Add your first job</Link>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          {STAGES.map((stage) => {
            const col = cards.filter((c) => c.stage === stage);
            return (
              <section key={stage} aria-labelledby={`col-${stage}`} className="bg-soft rounded-lg p-2 space-y-2 min-h-24">
                <h2 id={`col-${stage}`} className="text-sm px-1">{STAGE_LABEL[stage]} <span className="hint">({col.length})</span></h2>
                {col.map((c) => {
                  const overdue = c.next_action_due && c.next_action_due < today;
                  return (
                    <article key={c.id} className="card p-3 space-y-2 text-sm">
                      <Link href={`/jobs/${c.job.id}`} className="font-semibold hover:underline block">{c.job.title}</Link>
                      <p className="hint">{c.job.company}{c.job.location ? ` · ${c.job.location}` : ""}</p>
                      {c.closed_reason && <p className="hint">Closed: {c.closed_reason}</p>}
                      {c.applied_provenance === "candidate_confirmed" && <span className="pill">Submission confirmed by you</span>}
                      {c.next_action && (
                        <p className={overdue ? "text-bad" : ""}>
                          Next: {c.next_action}{c.next_action_due ? ` (by ${c.next_action_due})` : ""}
                        </p>
                      )}
                      <StageForm applicationId={c.id} stage={c.stage} back="/track" />
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
