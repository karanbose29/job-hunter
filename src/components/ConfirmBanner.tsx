import { confirmAction } from "@/app/track/actions";
import type { BoardCard } from "@/lib/services/applications";

/** Non-blocking question for applications the candidate went to submit elsewhere. */
export function ConfirmBanner({ cards, back }: { cards: BoardCard[]; back: string }) {
  if (cards.length === 0) return null;
  return (
    <section aria-label="Applications to confirm" className="space-y-2 mb-5">
      {cards.map((c) => (
        <form key={c.id} action={confirmAction} className="card flex flex-wrap items-center gap-3" style={{ borderColor: "var(--accent)" }}>
          <input type="hidden" name="application_id" value={c.id} />
          <input type="hidden" name="back" value={back} />
          <p className="flex-1 min-w-60">
            Did you submit your application for <strong>{c.job.title}</strong> at <strong>{c.job.company}</strong>?
          </p>
          <button name="answer" value="submitted" className="btn btn-primary">Submitted</button>
          <button name="answer" value="still_working" className="btn">Still working</button>
          <button name="answer" value="did_not_apply" className="btn">Didn&apos;t apply</button>
        </form>
      ))}
    </section>
  );
}
