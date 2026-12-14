"use client";

import { useState, type RefObject } from "react";
import { CopyButton } from "@/components/CopyButton";
import type { HandoffReason } from "@/lib/services/cv-generate";

const WHY: Record<HandoffReason, string> = {
  used: "Your free CV build is used, so this one runs in your own AI app. It costs nothing here.",
  busy: "Job Hunter's AI has done all it can for now. Your free build is still there: try again tomorrow, or build your CV in your own AI app now.",
  off: "Build your CV in your own AI app. It costs nothing here.",
  chosen: "Build your CV in your own AI app. Your free build is not used.",
};

/**
 * The same copy-and-paste route as HandoffPanel, for a CV instead of a job: there is no approved
 * profile or job to tie the request to, so the reply is checked against what the form still holds.
 */
export function CvHandoff({ heading, reason, request, canUseFree, onBack, onImport }: {
  heading: RefObject<HTMLHeadingElement | null>; reason: HandoffReason; request: string; canUseFree: boolean;
  onBack: () => void;
  /** Checks and saves the reply. Returns what went wrong, or null when the page is moving on. */
  onImport: (reply: string) => Promise<string | null>;
}) {
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const problem = await onImport(reply);
    if (problem) {
      setError(problem);
      setBusy(false);
    }
  }

  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([request], { type: "text/plain;charset=utf-8" }));
    a.download = "job-hunter-cv-request.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-4">
      <h2 ref={heading} tabIndex={-1}>Build it with your own AI app</h2>
      <p>{reason === "chosen" && !canUseFree ? WHY.off : WHY[reason]}</p>
      <ol className="list-decimal pl-5 space-y-1 text-sm">
        <li>Copy the request and paste it into ChatGPT, Claude or Gemini.</li>
        <li>Copy the whole reply and paste it below.</li>
        <li>We check it against what you entered and draft your CV.</li>
      </ol>
      <div className="card space-y-3">
        <div>
          <label htmlFor="cv-request" className="label">Request for your AI app</label>
          <textarea id="cv-request" readOnly value={request} className="textarea font-mono text-xs" style={{ minHeight: "9rem" }} />
          <p className="hint mt-1">Your name, email, phone number and links are left out. Your AI app&apos;s own privacy settings apply to what you paste there.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={request} label="Copy request" />
          <button type="button" className="btn" onClick={download}>Download as .txt</button>
        </div>
      </div>
      <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div>
          <label htmlFor="cv-reply" className="label">Paste the reply</label>
          <textarea id="cv-reply" required value={reply} onChange={(e) => setReply(e.target.value)} className="textarea font-mono text-xs" style={{ minHeight: "8rem" }} />
        </div>
        {error && <p role="alert" className="notice notice-err">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={busy || !reply.trim()}>{busy ? "Checking…" : "Check and draft my CV"}</button>
          <button type="button" className="btn" disabled={busy} onClick={onBack}>Change my answers</button>
        </div>
      </form>
    </div>
  );
}
