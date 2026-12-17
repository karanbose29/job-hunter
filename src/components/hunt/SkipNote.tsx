import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { REASON_LABEL, ruleValue, SORT_KINDS, type RuleJob } from "@/lib/sort-rules";
import { skipReasonAction, undoSkipReasonAction, unskipMatchAction } from "@/app/hunt/actions";

/**
 * After a match is skipped: the message, Undo, and an optional "Why?" whose answer sorts similar jobs
 * lower. Once a reason is given, Undo takes back just that reason. Plain forms, so it works without script.
 */
export function SkipNote({ ok, foundId, job, ruleId }: { ok: string; foundId: string; job: RuleJob | null; ruleId: string | null }) {
  const reasons = job && !ruleId ? SORT_KINDS.filter((k) => ruleValue(k, job)) : [];
  return (
    <div role="status" className="notice notice-ok space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="flex-1 min-w-48">{job && !ruleId ? `Skipped ${job.title} at ${job.company}.` : ok}</p>
        <form action={ruleId ? undoSkipReasonAction : unskipMatchAction}>
          <input type="hidden" name="found_id" value={foundId} />
          {ruleId && <input type="hidden" name="rule_id" value={ruleId} />}
          <SubmitButton className="card-link !min-h-9 font-semibold">Undo</SubmitButton>
        </form>
      </div>
      {reasons.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm">Why? (optional) Similar jobs will sort lower. They stay on your list.</p>
          <div className="flex flex-wrap gap-1.5">
            {reasons.map((k) => (
              <form key={k} action={skipReasonAction}>
                <input type="hidden" name="found_id" value={foundId} />
                <input type="hidden" name="kind" value={k} />
                <SubmitButton className="chip">{REASON_LABEL[k]}</SubmitButton>
              </form>
            ))}
          </div>
        </div>
      )}
      {ruleId && <p className="text-sm">You can change this on your <Link href="/profile#sorted-lower" className="link">profile</Link>.</p>}
    </div>
  );
}
