import { SubmitButton } from "@/components/SubmitButton";
import { WATCHLIST_MAX, type Watched } from "@/lib/services/assistant";
import { unwatchCompanyAction, watchCompanyAction } from "@/app/dashboard/actions";

/** Companies the candidate wants to hear about first. New matching roles there show in What to do next. */
export function WatchlistCard({ list, back }: { list: Watched[]; back: string }) {
  return (
    <section aria-labelledby="watch-h" className="card space-y-2">
      <h2 id="watch-h">Company watchlist</h2>
      <p className="hint text-sm">New roles at these companies that fit your profile show in What to do next.</p>
      {list.length > 0 && (
        <ul className="divide-y divide-[var(--line)]">
          {list.map((w) => (
            <li key={w.id} className="flex items-center gap-2 min-h-10">
              <span className="mr-auto break-words min-w-0">{w.company_name}</span>
              <form action={unwatchCompanyAction}>
                <input type="hidden" name="id" value={w.id} />
                <input type="hidden" name="back" value={back} />
                <SubmitButton className="link text-sm">Remove<span className="sr-only"> {w.company_name}</span></SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      )}
      {list.length < WATCHLIST_MAX && (
        <form action={watchCompanyAction} className="flex items-end gap-2">
          <input type="hidden" name="back" value={back} />
          <div className="flex-1 min-w-0">
            <label htmlFor="watch-company" className="label">Add a company</label>
            <input id="watch-company" name="company" required maxLength={200} className="input w-full" placeholder="e.g. Razorpay" />
          </div>
          <SubmitButton className="btn">Add</SubmitButton>
        </form>
      )}
    </section>
  );
}
