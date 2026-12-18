import { CopyButton } from "@/components/CopyButton";
import { SubmitButton } from "@/components/SubmitButton";
import { checkedInAction, sentAskAction } from "@/app/dashboard/actions";
import type { ReferralRow } from "@/lib/assistant";
import { gapParts, gapsIn, mailtoHref } from "@/lib/prep/drafts";
import { buildReferralAsk, buildReferralCheckIn, type AskChannel, type AskProfile } from "@/lib/referrals";

const CHANNEL_LABEL: Record<AskChannel, string> = { linkedin: "LinkedIn message", email: "Email" };

/**
 * A referral row's message, opened in place: the same one Referrals writes. LinkedIn and Email are
 * two disclosures sharing a name, so opening one closes the other, without script.
 */
export function AskPreview({ row, rowId, profile, label, primary, open = false }: {
  row: ReferralRow; rowId: string; profile: AskProfile | null; label: string; primary: boolean; open?: boolean;
}) {
  const build = row.kind === "ask" ? buildReferralAsk : buildReferralCheckIn;
  return (
    <details className="group open:basis-full" open={open}>
      <summary className={`btn list-none [&::-webkit-details-marker]:hidden ${primary ? "btn-primary" : ""}`}>
        <span className="group-open:hidden">Show draft</span><span className="hidden group-open:inline">Hide draft</span>
        <span className="sr-only">: {label}</span>
      </summary>
      <div className="mt-2 space-y-2 rounded-md bg-[var(--sheet)] p-3">
        {(["linkedin", "email"] as const).map((ch) => {
          const d = build(row.contact, row.role, profile, ch);
          const gaps = gapsIn(`${ch === "email" ? d.subject : ""}\n${d.body}`);
          return (
            <details key={ch} name={`ask-${rowId}`} open={ch === "linkedin"} className="group/ch">
              <summary className="chip list-none [&::-webkit-details-marker]:hidden cursor-pointer group-open/ch:bg-[var(--foreground)]! group-open/ch:text-[var(--background)]! group-open/ch:border-[var(--foreground)]!">{CHANNEL_LABEL[ch]}</summary>
              <div className="mt-2 space-y-2.5">
                {ch === "email" && (
                  <div>
                    <p className="hint text-xs">Subject</p>
                    <p className="font-semibold break-words">{d.subject}</p>
                  </div>
                )}
                <p className="text-sm whitespace-pre-wrap break-words rounded-md border border-[var(--border)] bg-[var(--surface)] p-2.5">
                  {gapParts(d.body).map((p, n) => (p.gap ? <mark key={n} className="gap-mark">{p.text}</mark> : p.text))}
                </p>
                {gaps.length > 0 && <p className="text-sm notice notice-warn">Fill in before sending: {gaps.join(", ")}</p>}
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={ch === "email" ? `${d.subject}\n\n${d.body}` : d.body} label="Copy message" />
                  {ch === "email" && <a href={mailtoHref(d.subject, d.body, row.contact.email)} className="btn">Open in my email app</a>}
                  {ch === "linkedin" && row.contact.profile_url && <a href={row.contact.profile_url} target="_blank" rel="noopener noreferrer nofollow" className="btn">Open their profile</a>}
                </div>
              </div>
            </details>
          );
        })}
        <p className="hint text-xs">Job Hunter never sends it. Copy it, send it yourself, then tap {row.kind === "ask" ? "I've sent it" : "I've checked in"}.</p>
      </div>
    </details>
  );
}

/** "I've sent it" or "I've checked in", beside the draft. */
export function AskDone({ row, back, label }: { row: ReferralRow; back: string; label: string }) {
  return row.kind === "ask" ? (
    <form action={sentAskAction}>
      <input type="hidden" name="job_id" value={row.jobId} />
      <input type="hidden" name="contact_id" value={row.contact.id} />
      <input type="hidden" name="back" value={back} />
      <SubmitButton className="card-link !min-h-9">I&apos;ve sent it<span className="sr-only">: {label}</span></SubmitButton>
    </form>
  ) : (
    <form action={checkedInAction}>
      <input type="hidden" name="link_id" value={row.linkId ?? ""} />
      <input type="hidden" name="back" value={back} />
      <SubmitButton className="card-link !min-h-9">I&apos;ve checked in<span className="sr-only">: {label}</span></SubmitButton>
    </form>
  );
}
