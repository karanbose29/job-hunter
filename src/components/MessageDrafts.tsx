import Link from "next/link";
import { CopyButton } from "@/components/CopyButton";
import { SubmitButton } from "@/components/SubmitButton";
import { DRAFT_LABEL, gapsIn, mailtoHref } from "@/lib/prep/drafts";
import type { MessageDraft } from "@/lib/services/prep";
import { resetMessageAction, saveMessageAction } from "@/app/jobs/[id]/actions";

/**
 * Drafts for this application. They start from the approved profile (facts quoted as written) and
 * are the candidate's to edit. Job Hunter never sends them: Copy, or open in their own email app.
 */
export function MessageDrafts({ jobId, drafts, approved, recipients = [], back, open }: { jobId: string; drafts: MessageDraft[]; approved: boolean; recipients?: { name: string; email: string }[]; back?: string; open?: string }) {
  return (
    <section id="messages" className="space-y-3" aria-labelledby="messages-h">
      <h2 id="messages-h">Messages</h2>
      <p className="hint text-sm">
        Drafts to edit and send yourself. Job Hunter does not send email. {approved ? "They quote your approved profile word for word; fill in the parts in [brackets]." : "Approve your profile to start them from your facts."}{" "}
        <Link href="/answers" className="link">Saved answers</Link>
      </p>
      {drafts.map((d) => {
        const gaps = gapsIn(`${d.subject}\n${d.body}`);
        return (
          <details key={d.kind} id={`message-${d.kind}`} className="card scroll-mt-20" open={open === d.kind}>
            <summary className="cursor-pointer font-medium">
              {DRAFT_LABEL[d.kind]} <span className="hint text-sm font-normal">· {d.saved ? "your saved draft" : "not saved yet"}</span>
            </summary>
            <form action={saveMessageAction} className="space-y-2 mt-3">
              <input type="hidden" name="job_id" value={jobId} />
              <input type="hidden" name="kind" value={d.kind} />
              {back && <input type="hidden" name="back" value={back} />}
              <div><label htmlFor={`subj-${d.kind}`} className="label">Subject</label><input id={`subj-${d.kind}`} name="subject" defaultValue={d.subject} maxLength={300} className="input w-full" /></div>
              <div><label htmlFor={`body-${d.kind}`} className="label">Message</label><textarea id={`body-${d.kind}`} name="body" defaultValue={d.body} maxLength={6000} rows={12} className="textarea w-full" /></div>
              {gaps.length > 0 && <p className="text-sm notice notice-warn">Fill in before sending: {gaps.join(", ")}</p>}
              {d.fact_ids.length > 0 && <p className="hint text-xs">Quotes {d.fact_ids.length === 1 ? "a line" : `${d.fact_ids.length} lines`} from your profile.</p>}
              <div className="flex flex-wrap gap-2 items-center">
                <SubmitButton className="btn btn-primary">Save draft</SubmitButton>
                <CopyButton text={`${d.subject}\n\n${d.body}`} label="Copy" />
                <a href={mailtoHref(d.subject, d.body)} className="btn">Open in my email app</a>
                {recipients.map((r) => <a key={r.email} href={mailtoHref(d.subject, d.body, r.email)} className="btn">Email {r.name}</a>)}
                {d.saved && <SubmitButton formAction={resetMessageAction}>Start again from profile</SubmitButton>}
              </div>
              <p className="hint text-xs">Copy and the email app use the last saved version.</p>
            </form>
          </details>
        );
      })}
    </section>
  );
}
