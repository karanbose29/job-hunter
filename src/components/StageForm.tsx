import { moveStageAction } from "@/app/track/actions";
import { OUTCOME_LABEL, OUTCOMES, STAGE_LABEL, STAGES, type Stage } from "@/lib/services/types";

/** Keyboard-friendly way to move a card (no drag and drop needed). Closing asks how it ended; those fields show once Closed is picked. */
export function StageForm({ applicationId, stage, back }: { applicationId: string; stage: Stage; back: string }) {
  return (
    <form action={moveStageAction} className="stage-form space-y-2">
      <input type="hidden" name="application_id" value={applicationId} />
      <input type="hidden" name="back" value={back} />
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor={`stage-${applicationId}`} className="label">Move to</label>
          <select id={`stage-${applicationId}`} name="stage" defaultValue={stage} className="select text-sm">
            {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
          </select>
        </div>
        <div className="closing-field">
          <label htmlFor={`outcome-${applicationId}`} className="label">Outcome, if closing</label>
          <select id={`outcome-${applicationId}`} name="outcome" defaultValue="" className="select text-sm">
            <option value="">Choose</option>
            {OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
          </select>
        </div>
      </div>
      <div className="closing-field">
        <label htmlFor={`note-${applicationId}`} className="label">Note, if closing (optional)</label>
        <input id={`note-${applicationId}`} name="note" maxLength={200} className="input text-sm" />
      </div>
      <button className="btn text-sm">Move</button>
    </form>
  );
}
