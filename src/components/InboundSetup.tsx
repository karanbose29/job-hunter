import { CopyButton } from "@/components/CopyButton";
import type { InboundSetup as Setup } from "@/lib/services/inbound-email";

const time = (s: string) => new Date(s).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Find jobs: forward your own job-alert emails to your Job Hunter address. */
export function InboundSetup({ setup }: { setup: Setup }) {
  const v = setup.verification;
  return (
    <details className="card space-y-4" open={Boolean(v)} id="alerts-forwarding">
      <summary className="cursor-pointer"><h2 className="inline">Add jobs from your LinkedIn and Naukri alerts</h2> <span className="hint text-sm">(optional)</span></summary>
      <p className="text-sm">Forward the job alert emails you already get, and their jobs appear in this list, matched to your profile. Job Hunter only reads the job links in those emails; it never signs in to LinkedIn or Naukri.</p>

      {v && (
        <div className="notice notice-ok space-y-2" role="status">
          <p className="font-medium">Gmail confirmation code ready{v.code ? <>: <span className="font-mono text-lg tracking-wider">{v.code}</span></> : null}</p>
          <p className="text-sm">Received at {time(v.received_at)}. Enter it in Gmail&apos;s forwarding settings{v.confirm_url ? ", or confirm with Google's link" : ""}.</p>
          <div className="flex flex-wrap gap-2">
            {v.code && <CopyButton text={v.code} label="Copy code" />}
            {v.confirm_url && <a href={v.confirm_url} target="_blank" rel="noopener noreferrer" className="btn">Confirm in Gmail</a>}
          </div>
        </div>
      )}

      <div className="space-y-1">
        <span className="label">Your forwarding address</span>
        <div className="flex flex-wrap items-center gap-2">
          <code className="input select-all break-all">{setup.address}</code>
          <CopyButton text={setup.address} label="Copy address" />
        </div>
      </div>

      <ol className="list-decimal pl-5 space-y-2 text-sm">
        <li>In Gmail on a computer, open <strong>Settings → See all settings → Forwarding and POP/IMAP</strong>, choose <strong>Add a forwarding address</strong> and paste your address.</li>
        <li>Gmail sends a confirmation code to that address. It appears here within a minute: reload this page, then enter the code in Gmail.</li>
        <li>Download the filter below and import it under <strong>Filters and Blocked Addresses → Import filters</strong>. Only job alerts are forwarded; the rest of your email stays in Gmail.</li>
      </ol>
      <a href="/api/sources/gmail-filter" download="job-hunter-filters.xml" className="btn">Download Gmail filter</a>
      <p className="hint text-sm">Gmail&apos;s forwarding and filter settings are only on the computer version of Gmail. You can stop at any time by deleting the filter.</p>
    </details>
  );
}
