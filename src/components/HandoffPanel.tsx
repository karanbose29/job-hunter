"use client";
import { useMemo, useState } from "react";
import { buildHandoffPackage } from "@/lib/ai/handoff";
import type { JobInput } from "@/lib/fit/assess";
import type { ProfileData } from "@/lib/profile";
import { importAction } from "@/app/jobs/[id]/actions";

/** Route A: the candidate copies a package into their own AI app and pastes the answer back. */
export function HandoffPanel({ jobId, profile, profileVersionId, jobFingerprint, job }: {
  jobId: string; profile: ProfileData; profileVersionId: string; jobFingerprint: string; job: JobInput;
}) {
  const [selected, setSelected] = useState<string[]>(profile.facts.map((f) => f.id));
  const [includeContact, setIncludeContact] = useState(false);
  const [copied, setCopied] = useState(false);
  const pkg = useMemo(
    () => buildHandoffPackage(profile, job, { factIds: selected, includeContact }),
    [profile, job, selected, includeContact],
  );
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  async function copy() {
    await navigator.clipboard.writeText(pkg);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }
  function download() {
    const blob = new Blob([pkg], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `job-hunter-request-${job.company.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-4">
      <ol className="list-decimal pl-5 space-y-1 text-sm">
        <li>Choose which facts to share. Contact details are left out unless you include them.</li>
        <li>Copy the request and paste it into ChatGPT, Claude or Gemini, in the app you already use.</li>
        <li>Paste the whole reply back here. We check it against your facts before you approve anything.</li>
      </ol>
      <p className="hint">Your AI app&apos;s own privacy settings apply to what you paste there. Job Hunter does not send anything to it.</p>
      <fieldset className="card space-y-1 max-h-64 overflow-auto">
        <legend className="label px-1">Facts to share ({selected.length}/{profile.facts.length})</legend>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={includeContact} onChange={(e) => setIncludeContact(e.target.checked)} /> Include my name</label>
        {profile.facts.map((f) => (
          <label key={f.id} className="flex gap-2 text-sm">
            <input type="checkbox" checked={selected.includes(f.id)} onChange={() => toggle(f.id)} />
            <span><strong>{f.id}</strong> {f.text}</span>
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor="pkg" className="label">Request for your AI app</label>
        <textarea id="pkg" readOnly value={pkg} className="textarea font-mono text-xs" style={{ minHeight: "10rem" }} />
        <div className="flex gap-2 mt-2">
          <button type="button" onClick={copy} className="btn btn-primary" disabled={selected.length === 0}>{copied ? "Copied" : "Copy request"}</button>
          <button type="button" onClick={download} className="btn" disabled={selected.length === 0}>Download as .txt</button>
        </div>
      </div>
      <form action={importAction} className="card space-y-3">
        <input type="hidden" name="job_id" value={jobId} />
        <input type="hidden" name="fact_ids" value={selected.join(",")} />
        <input type="hidden" name="profile_version_id" value={profileVersionId} />
        <input type="hidden" name="job_fingerprint" value={jobFingerprint} />
        <div>
          <label htmlFor="provider" className="label">Which app did you use? (optional)</label>
          <select id="provider" name="provider" className="select" defaultValue="">
            <option value="">Prefer not to say</option><option value="chatgpt">ChatGPT</option>
            <option value="claude">Claude</option><option value="gemini">Gemini</option><option value="other">Other</option>
          </select>
        </div>
        <div>
          <label htmlFor="result" className="label">Paste the reply</label>
          <textarea id="result" name="result" required className="textarea font-mono text-xs" style={{ minHeight: "8rem" }} />
        </div>
        <button className="btn btn-primary">Check and import</button>
      </form>
    </div>
  );
}
