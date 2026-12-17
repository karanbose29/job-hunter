import Link from "next/link";
import { CopyButton } from "@/components/CopyButton";
import { gapParts, gapsIn, mailtoHref } from "@/lib/prep/drafts";
import type { RowDraft } from "@/lib/services/prep";

/**
 * A row's message, opened in place: read it, copy it or open it in the candidate's own email app.
 * Editing stays on the job page. A plain disclosure, so it opens without script.
 */
export function DraftPreview({ draft, jobId, label, primary, open = false }: { draft: RowDraft; jobId: string; label: string; primary: boolean; open?: boolean }) {
  const gaps = gapsIn(`${draft.subject}\n${draft.body}`);
  const text = `${draft.subject}\n\n${draft.body}`;
  return (
    <details className="group open:basis-full" open={open}>
      <summary className={`btn list-none [&::-webkit-details-marker]:hidden ${primary ? "btn-primary" : ""}`}>
        <span className="group-open:hidden">Show draft</span><span className="hidden group-open:inline">Hide draft</span>
        <span className="sr-only">: {label}</span>
      </summary>
      <div className="mt-2 space-y-2.5 rounded-md bg-[var(--sheet)] p-3">
        <p className="hint text-xs">{draft.saved ? "Your saved draft." : "Started from your profile. Not edited yet."}</p>
        <div>
          <p className="hint text-xs">Subject</p>
          <p className="font-semibold break-words">{draft.subject}</p>
        </div>
        <p className="text-sm whitespace-pre-wrap break-words rounded-md border border-[var(--border)] bg-[var(--surface)] p-2.5">
          {gapParts(draft.body).map((p, n) => (p.gap ? <mark key={n} className="gap-mark">{p.text}</mark> : p.text))}
        </p>
        {gaps.length > 0 && <p className="text-sm notice notice-warn">Fill in before sending: {gaps.join(", ")}</p>}
        <div className="flex flex-wrap gap-2">
          <CopyButton text={text} label="Copy" />
          <a href={mailtoHref(draft.subject, draft.body)} className="btn">Open in email app</a>
          {draft.recipients.map((r) => <a key={r.email} href={mailtoHref(draft.subject, draft.body, r.email)} className="btn">Email {r.name}</a>)}
        </div>
        <Link href={`/jobs/${jobId}?tab=prepare&draft=${draft.kind}#message-${draft.kind}`} className="link text-sm inline-flex items-center min-h-9">Edit on the job page</Link>
        <p className="hint text-xs">Job Hunter does not send email. Copy it, or open it in your own email app.</p>
      </div>
    </details>
  );
}
