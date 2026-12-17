import { SubmitButton } from "@/components/SubmitButton";
import { ruleLabel, type SortRule } from "@/lib/sort-rules";
import { removeSortRuleAction } from "@/app/profile/actions";

/** The candidate's "sort lower" rules from skipping matches on Hunt, each with Remove. */
export function SortedLower({ rules }: { rules: SortRule[] }) {
  return (
    <section id="sorted-lower" aria-labelledby="sorted-lower-h" className="card space-y-2 scroll-mt-20">
      <h2 id="sorted-lower-h" className="text-base font-semibold">Sorted lower on Hunt</h2>
      <p className="hint text-sm">From the reasons you gave when skipping a match. These jobs still show, after others that fit as well.</p>
      {rules.length === 0 ? <p className="hint text-sm">Nothing yet.</p> : (
        <ul className="divide-y divide-[var(--line)]">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-2 min-h-10">
              <span className="mr-auto break-words min-w-0">{ruleLabel(r)}</span>
              <form action={removeSortRuleAction}>
                <input type="hidden" name="id" value={r.id} />
                <SubmitButton className="card-link !min-h-9">Remove<span className="sr-only"> {ruleLabel(r)}</span></SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
