import { moveStageAction } from "@/app/track/actions";
import { STAGE_LABEL, STAGES, type Stage } from "@/lib/services/types";

/** Keyboard-friendly way to move a card (no drag and drop needed). */
export function StageForm({ applicationId, stage, back }: { applicationId: string; stage: Stage; back: string }) {
  return (
    <form action={moveStageAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="application_id" value={applicationId} />
      <input type="hidden" name="back" value={back} />
      <div>
        <label htmlFor={`stage-${applicationId}`} className="sr-only">Move to stage</label>
        <select id={`stage-${applicationId}`} name="stage" defaultValue={stage} className="select text-sm">
          {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`reason-${applicationId}`} className="sr-only">Reason if closing</label>
        <select id={`reason-${applicationId}`} name="closed_reason" defaultValue="" className="select text-sm">
          <option value="">Reason (if closing)</option>
          <option>Rejected</option><option>Withdrew</option><option>Role filled or closed</option>
          <option>Accepted another offer</option><option>Not a fit</option><option>No response</option>
        </select>
      </div>
      <button className="btn text-sm">Move</button>
    </form>
  );
}
