import { SubmitButton } from "@/components/SubmitButton";
import { WATCHLIST_MAX, type Watched } from "@/lib/services/assistant";
import { unwatchCompanyAction, watchCompanyAction } from "@/app/dashboard/actions";

/** The list with Remove, and Add. `id` keeps the two copies (phone and desktop) apart. */
function Manage({ list, back, id }: { list: Watched[]; back: string; id: string }) {
  return (
    <>
      {list.length > 0 && (
        <ul className="divide-y divide-[var(--line)]">
          {list.map((w) => (
            <li key={w.id} className="flex items-center gap-2 min-h-10">
              <span className="mr-auto break-words min-w-0">{w.company_name}</span>
              <form action={unwatchCompanyAction}>
                <input type="hidden" name="id" value={w.id} />
                <input type="hidden" name="back" value={back} />
                <SubmitButton className="card-link !min-h-9">Remove<span className="sr-only"> {w.company_name}</span></SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      )}
      {list.length < WATCHLIST_MAX && (
        <form action={watchCompanyAction} className="flex items-end gap-2">
          <input type="hidden" name="back" value={back} />
          <div className="flex-1 min-w-0">
            <label htmlFor={`${id}-company`} className="label">Add a company</label>
            <input id={`${id}-company`} name="company" required maxLength={200} className="input w-full" placeholder="e.g. Razorpay" />
          </div>
          <SubmitButton className="btn">Add</SubmitButton>
        </form>
      )}
    </>
  );
}

/**
 * Companies the candidate wants to hear about first. On phones it is one line that opens to manage
 * the list; on wider screens the whole card shows.
 */
export function WatchlistCard({ list, back }: { list: Watched[]; back: string }) {
  const names = list.map((w) => w.company_name).join(" · ");
  return (
    <>
      <section aria-labelledby="watch-h-phone" className="card space-y-2 lg:hidden">
        <h2 id="watch-h-phone">Company watchlist</h2>
        <p className="text-sm break-words">{names || <span className="hint">No companies yet. New roles at companies you add show in Needs your attention.</span>}</p>
        <details>
          <summary className="card-link !min-h-9 inline-flex items-center">{list.length ? "Manage watchlist" : "Add a company"}</summary>
          <div className="mt-2 space-y-2"><Manage list={list} back={back} id="watch-phone" /></div>
        </details>
      </section>
      <section aria-labelledby="watch-h" className="card space-y-2 hidden lg:block">
        <h2 id="watch-h">Company watchlist</h2>
        <p className="hint text-sm">New roles at these companies that fit your profile show in Needs your attention.</p>
        <Manage list={list} back={back} id="watch" />
      </section>
    </>
  );
}
