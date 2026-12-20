import { approveDocAction, documentUseAction } from "@/app/jobs/[id]/actions";
import { CopyButton } from "@/components/CopyButton";
import { LetterField } from "@/components/LetterField";
import { readableReason } from "@/lib/ai/handoff";
import { aiSource } from "@/lib/ai/provenance";
import type { DocumentVersion, SourceFact } from "@/lib/services/documents";

function Checks({ checks }: { checks: { severity: string; message: string }[] }) {
  if (checks.length === 0) return <p className="hint">Our checks raised nothing here. They look for common problems and can miss others, so compare it with your facts.</p>;
  return (
    <ul className="text-sm space-y-1">
      {checks.map((c, i) => (
        <li key={i} className={c.severity === "block" ? "text-bad" : "text-warn"}>{c.severity === "block" ? "Blocked: " : "Check: "}{c.message}</li>
      ))}
    </ul>
  );
}

function Sources({ sources }: { sources?: SourceFact[] }) {
  if (!sources?.length) return null;
  return (
    <ul className="hint list-none space-y-0.5">
      {sources.map((f) => <li key={f.id}>From your CV: {f.text}</li>)}
    </ul>
  );
}

/**
 * One prepared document: a draft to check and approve, or an approved one to download. `back` is the
 * page to return to after approving or marking it as used (the job's page when not given).
 */
export function DocumentCard({ doc, jobId, currentJob, unplaced, back, main = true }: {
  doc: DocumentVersion; jobId: string; currentJob: { title: string; company: string; location: string | null }; unplaced?: number; back?: string;
  /** Whether this card holds the screen's main action. */
  main?: boolean;
}) {
  const c = doc.content;
  const snap = c.job;
  const jobChanged = snap && (snap.title !== currentJob.title || snap.company !== currentJob.company || (snap.location ?? null) !== (currentJob.location ?? null));
  const meta = (
    <p className="hint">
      {doc.kind === "cover_letter" ? "Cover letter" : "CV wording"} · from {aiSource(doc.reported_provider, "your")}{c.adapted_from ? `, adapted from your ${c.adapted_from.company} package` : ""} ·{" "}
      {doc.status === "approved" ? (doc.usage_label === "submitted" ? "You marked this as used in your application" : "Prepared, not marked as used") : "Draft, not approved"}
    </p>
  );
  const changedNote = jobChanged ? (
    <p className="notice notice-warn">Prepared for this job as it was then: {snap.title} at {snap.company}{snap.location ? `, ${snap.location}` : ""}. The job has been edited since.</p>
  ) : !snap ? (
    <p className="hint">Prepared before Job Hunter recorded the job&apos;s details with each document, so we cannot show which version of the job it was written for. Downloads name the job as it is now.</p>
  ) : null;
  if (doc.status === "approved") {
    return (
      <div className="card space-y-2">
        {meta}
        {changedNote}
        {doc.kind === "cv_wording" && (
          <p className="hint text-sm">
            The complete CV is your approved profile from when this was prepared, with the lines you accepted. Your original CV and profile are not changed.
            {unplaced ? ` ${unplaced} accepted ${unplaced === 1 ? "line does not match a line" : "lines do not match lines"} in that profile exactly, so ${unplaced === 1 ? "it is" : "they are"} left out of the CV; ${unplaced === 1 ? "it is" : "they are"} on the wording sheet.` : ""}
          </p>
        )}
        {"text" in c && <p className="whitespace-pre-wrap text-sm">{c.text}</p>}
        <div className="flex flex-wrap gap-2">
          {"text" in c && <CopyButton text={c.text} label="Copy text" />}
          {doc.kind === "cv_wording" ? (
            <>
              <a href={`/jobs/${jobId}/documents/${doc.id}?format=cv`} className={main ? "btn btn-primary" : "btn"}>Complete CV (Word)</a>
              <a href={`/jobs/${jobId}/documents/${doc.id}?format=cv-txt`} className="btn">Complete CV (text)</a>
              <a href={`/jobs/${jobId}/documents/${doc.id}?format=docx`} className="btn">Wording sheet (Word)</a>
              <a href={`/jobs/${jobId}/documents/${doc.id}`} className="btn">Wording sheet (text)</a>
            </>
          ) : (
            <>
              <a href={`/jobs/${jobId}/documents/${doc.id}?format=docx`} className={main ? "btn btn-primary" : "btn"}>Download Word (.docx)</a>
              <a href={`/jobs/${jobId}/documents/${doc.id}`} className="btn">Plain text (.txt)</a>
            </>
          )}
          <form action={documentUseAction}>
            <input type="hidden" name="job_id" value={jobId} />
            {back && <input type="hidden" name="back" value={back} />}
            <input type="hidden" name="doc_id" value={doc.id} />
            <input type="hidden" name="used" value={doc.usage_label === "submitted" ? "no" : "yes"} />
            <button className="btn">{doc.usage_label === "submitted" ? "Unmark as used" : "I used this in my application"}</button>
          </form>
        </div>
      </div>
    );
  }
  return (
    <form action={approveDocAction} className="card space-y-3">
      <input type="hidden" name="job_id" value={jobId} />
      {back && <input type="hidden" name="back" value={back} />}
      <input type="hidden" name="doc_id" value={doc.id} />
      {meta}
      {changedNote}
      {"items" in c ? (
        <ul className="space-y-3">
          {c.items.map((item, i) => {
            // Drafts saved before reasons were cleaned can still cite our fact ids, so clean them again here.
            const reason = item.reason ? readableReason(item.reason, [item.original, item.proposed, ...(item.sources ?? []).map((f) => f.text), currentJob.title, currentJob.company].join("\n")) : "";
            const blocked = item.checks.some((x) => x.severity === "block");
            return (
              <li key={i} className="border-t border-border pt-3 space-y-1">
                <label className="flex gap-2 items-start">
                  <input type="checkbox" name="accept" value={i} disabled={blocked} className="mt-1" />
                  <span>
                    {item.original && <span className="block hint line-through">{item.original}</span>}
                    <span className="block">{item.proposed}</span>
                    {reason ? <span className="block hint">{reason}</span> : !item.fact_ids.length && <span className="block hint">Not based on any line of your CV.</span>}
                  </span>
                </label>
                <Sources sources={item.sources} />
                <Checks checks={item.checks} />
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="space-y-2">
          <LetterField id={`text-${doc.id}`} text={c.text} />
          <Sources sources={c.sources} />
          <Checks checks={c.checks} />
        </div>
      )}
      {"items" in c && <p className="hint">Nothing is ticked for you. Tick only the lines that are true for you, after comparing each with your facts.</p>}
      <button className={main ? "btn btn-primary" : "btn"}>{"items" in c ? "Approve ticked lines" : "Approve"}</button>
    </form>
  );
}
