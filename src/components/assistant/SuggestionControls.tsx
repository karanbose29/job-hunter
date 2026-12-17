import { SubmitButton } from "@/components/SubmitButton";
import { DISMISS_REASONS, SNOOZE_DAYS, type Suggestion } from "@/lib/assistant";
import { completeSuggestionAction, dismissSuggestionAction, snoozeSuggestionAction } from "@/app/dashboard/actions";

/** Done, Snooze and Dismiss for one suggestion. Plain forms and a disclosure, so they work without script. */
export function SuggestionControls({ s, back }: { s: Suggestion; back: string }) {
  const hidden = <><input type="hidden" name="key" value={s.key} /><input type="hidden" name="back" value={back} /></>;
  const label = `${s.what}, ${s.about}`;
  return (
    <>
      {s.done && (
        <form action={completeSuggestionAction}>{hidden}<SubmitButton className="card-link !min-h-9">{s.done}<span className="sr-only">: {label}</span></SubmitButton></form>
      )}
      <details className="basis-full">
        <summary className="card-link !min-h-9 inline-flex items-center">Snooze or dismiss<span className="sr-only">: {label}</span></summary>
        <div className="mt-2 space-y-3 rounded-md bg-[var(--sheet)] p-3">
          <form action={snoozeSuggestionAction} className="flex flex-wrap items-center gap-2">
            {hidden}
            <span className="hint text-sm">Snooze for</span>
            {SNOOZE_DAYS.map((d) => <SubmitButton key={d} name="days" value={String(d)} className="btn text-sm">{d} days</SubmitButton>)}
          </form>
          <form action={dismissSuggestionAction} className="space-y-2">
            {hidden}
            <fieldset className="space-y-2">
              <legend className="hint text-sm">Or dismiss it. Why? (optional)</legend>
              <div className="flex flex-wrap gap-1.5">
                {DISMISS_REASONS.map((r) => (
                  <label key={r} className="pill-choice"><input type="radio" name="reason" value={r} className="sr-only" /><span>{r}</span></label>
                ))}
              </div>
            </fieldset>
            <SubmitButton className="btn text-sm">Dismiss</SubmitButton>
          </form>
        </div>
      </details>
    </>
  );
}
