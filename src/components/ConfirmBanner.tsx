import { confirmAction } from "@/app/track/actions";
import type { BoardCard } from "@/lib/services/applications";

/** Non-blocking question for applications the candidate went to submit elsewhere. */
export function ConfirmBanner({ cards, back }: { cards: BoardCard[]; back: string }) {
  if (cards.length === 0) return null;
  return (
    <section aria-label="Applications to confirm" className="confirm-list space-y-2 mb-4">
      {cards.map((c) => (
        <form key={c.id} action={confirmAction} className="card flex flex-wrap items-center gap-3" style={{ borderColor: "var(--border-strong)" }}>
          <input type="hidden" name="application_id" value={c.id} />
          <input type="hidden" name="back" value={back} />
          <p className="flex-1 min-w-60">
            Did you submit your application for <strong>{c.job.title}</strong> at <strong>{c.job.company}</strong>?
          </p>
          <button name="answer" value="submitted" className="btn">Submitted</button>
          <button name="answer" value="still_working" className="btn">Still working</button>
          <button name="answer" value="did_not_apply" className="btn">Didn&apos;t apply</button>
        </form>
      ))}
    </section>
  );
}

/**
 * Always-available confirmation for a submitted-stage card the candidate has not confirmed
 * (moved to Applied by hand, or snoozed with "Still working"). No need to move stages or reopen the site.
 */
export function ConfirmSubmitted({ applicationId, back, compact = false }: { applicationId: string; back: string; compact?: boolean }) {
  return (
    <form action={confirmAction} className={compact ? "" : "space-y-1"}>
      <input type="hidden" name="application_id" value={applicationId} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="answer" value="submitted" />
      {!compact && <p className="hint">Not yet confirmed by you.</p>}
      <button className="btn text-sm">Confirm I submitted</button>
    </form>
  );
}
