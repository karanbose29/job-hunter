"use client";
import { useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { SubmitButton } from "@/components/SubmitButton";
import { markAskedAction } from "@/app/contacts/actions";
import { gapsIn, mailtoHref } from "@/lib/prep/drafts";
import { buildReferralAsk, type AskChannel, type AskProfile, type CompanyPath, type GraphContact } from "@/lib/referrals";

/** A referral request to one person about one role. It starts from what the candidate told us and is theirs to edit and send. */
export function AskDraft({ contact, path, profile, back, onClose }: {
  contact: GraphContact; path: CompanyPath; profile: AskProfile | null; back: string;
  /** Shows a Close button, for a draft opened inside a card. */
  onClose?: () => void;
}) {
  const [at, setAt] = useState(0);
  const [channel, setChannel] = useState<AskChannel>("linkedin");
  const [edited, setEdited] = useState<{ subject: string; body: string } | null>(null);
  const role = path.roles[at];
  const draft = edited ?? buildReferralAsk(contact, { ...role, company: path.name }, profile, channel);
  const gaps = gapsIn(`${channel === "email" ? draft.subject : ""}\n${draft.body}`);
  // Another role or channel starts again from the template.
  const restart = (change: () => void) => { change(); setEdited(null); };
  return (
    <section className="space-y-3" aria-labelledby="ask-h">
      <h3 id="ask-h" className="font-semibold">Your request to {contact.name}</h3>
      <div>
        <label htmlFor="ask-role" className="label">Role</label>
        <select id="ask-role" className="select" value={at} onChange={(e) => restart(() => setAt(Number(e.target.value)))}>
          {path.roles.map((r, i) => <option key={i} value={i}>{r.title}{r.roleId ? ` (${r.roleId})` : ""} · {r.status}</option>)}
        </select>
      </div>
      <div role="group" aria-label="Where you will send it" className="flex gap-2">
        {(["linkedin", "email"] as const).map((c) => (
          <button key={c} type="button" className="btn" aria-pressed={channel === c} onClick={() => restart(() => setChannel(c))}>{c === "linkedin" ? "LinkedIn message" : "Email"}</button>
        ))}
      </div>
      {channel === "email" && (
        <div><label htmlFor="ask-subject" className="label">Subject</label><input id="ask-subject" className="input" maxLength={300} value={draft.subject} onChange={(e) => setEdited({ ...draft, subject: e.target.value })} /></div>
      )}
      <div><label htmlFor="ask-body" className="label">Message</label><textarea id="ask-body" className="textarea" rows={13} maxLength={6000} value={draft.body} onChange={(e) => setEdited({ ...draft, body: e.target.value })} /></div>
      {gaps.length > 0 && <p className="text-sm notice notice-warn">Fill in before sending: {gaps.join(", ")}</p>}
      <div className="flex flex-wrap gap-2 items-center">
        <CopyButton text={channel === "email" ? `${draft.subject}\n\n${draft.body}` : draft.body} label="Copy message" className="btn btn-primary" />
        {channel === "email" && <a href={mailtoHref(draft.subject, draft.body, contact.email)} className="btn">Open in my email app</a>}
        {channel === "linkedin" && contact.profile_url && <a href={contact.profile_url} target="_blank" rel="noopener noreferrer nofollow" className="btn">Open their profile</a>}
        {edited && <button type="button" className="btn" onClick={() => setEdited(null)}>Start again</button>}
      </div>
      <p className="hint">Job Hunter never sends it, and does not keep it. Copy it, send it yourself, then mark it sent.</p>
      {role.jobId ? (
        <form action={markAskedAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="job_id" value={role.jobId} />
          <input type="hidden" name="contact_id" value={contact.id} />
          <SubmitButton className="btn">I&apos;ve sent it<span className="sr-only"> to {contact.name}</span></SubmitButton>
          {onClose && <button type="button" className="btn btn-link" onClick={onClose}>Close</button>}
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="hint m-0">You haven&apos;t saved this job, so this ask can&apos;t be tracked. Save it from Jobs or Hunt first.</p>
          {onClose && <button type="button" className="btn btn-link" onClick={onClose}>Close</button>}
        </div>
      )}
    </section>
  );
}
