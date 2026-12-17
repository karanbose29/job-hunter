import { SubmitButton } from "@/components/SubmitButton";
import { DISMISS_REASONS, SNOOZE_DAYS, type Suggestion } from "@/lib/assistant";
import { completeSuggestionAction, dismissSuggestionAction, snoozeSuggestionAction } from "@/app/dashboard/actions";

/** Done, Snooze and Dismiss for one suggestion. Plain forms, so they work without script. */
export function SuggestionControls({ s, back }: { s: Suggestion; back: string }) {
  const hidden = <><input type="hidden" name="key" value={s.key} /><input type="hidden" name="back" value={back} /></>;
  const label = `${s.what}, ${s.about}`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {s.done && (
        <form action={completeSuggestionAction}>{hidden}<SubmitButton className="link">{s.done}<span className="sr-only">: {label}</span></SubmitButton></form>
      )}
      <details>
        <summary className="cursor-pointer link">Snooze or dismiss<span className="sr-only">: {label}</span></summary>
        <div className="mt-2 space-y-2">
          <form action={snoozeSuggestionAction} className="flex flex-wrap items-center gap-2">
            {hidden}
            <span className="hint">Snooze for</span>
            {SNOOZE_DAYS.map((d) => <SubmitButton key={d} name="days" value={String(d)} className="btn text-sm">{d} days</SubmitButton>)}
          </form>
          <form action={dismissSuggestionAction} className="flex flex-wrap items-end gap-2">
            {hidden}
            <div>
              <label htmlFor={`reason-${s.id}`} className="label">Reason (optional)</label>
              <select id={`reason-${s.id}`} name="reason" defaultValue="" className="input">
                <option value="">No reason</option>
                {DISMISS_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </div>
            <SubmitButton className="btn text-sm">Dismiss</SubmitButton>
          </form>
        </div>
      </details>
    </div>
  );
}
