"use client";
import { useState, useTransition } from "react";
import type { Fact } from "@/lib/profile";
import { createRequestAction, importAction } from "@/app/jobs/[id]/actions";
import { factBlocks } from "@/lib/fact-groups";

/**
 * Route A: the candidate copies a request into their own AI app and pastes the answer back.
 * Each request is saved first, with exactly the facts chosen here; the reply must name it.
 */
export function HandoffPanel({ jobId, company, facts, hasName, back, next, foldFacts = false }: {
  jobId: string; company: string; facts: Pick<Fact, "id" | "kind" | "text">[]; hasName: boolean;
  /** Keep the facts list closed behind "Choose facts" until asked for: every fact is ticked to start with. */
  foldFacts?: boolean;
  /** Where to go if the reply cannot be imported, and once it is. The job's page when not given. */
  back?: string; next?: string;
}) {
  const [selected, setSelected] = useState<string[]>(facts.map((f) => f.id));
  const [includeContact, setIncludeContact] = useState(false);
  const [request, setRequest] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [taken, setTaken] = useState(false); // once the request is copied or downloaded, the next step is the reply
  const [creating, startCreating] = useTransition();

  // Any change to what is shared makes the saved request out of date; a new one must be created.
  function changed(update: () => void) {
    update();
    setRequest(null);
    setCopied(false);
    setTaken(false);
  }
  const toggle = (id: string) => changed(() => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])));
  // A role heading stands for one or more facts (title, employer, dates): ticking it ticks them all.
  const toggleAll = (ids: string[]) => changed(() => setSelected((s) => (ids.every((i) => s.includes(i)) ? s.filter((x) => !ids.includes(x)) : [...new Set([...s, ...ids])])));
  const blocks = factBlocks(facts);

  function create() {
    setError(null);
    startCreating(async () => {
      const res = await createRequestAction(jobId, selected, includeContact);
      if (res.ok) setRequest({ id: res.id, text: res.text });
      else setError(res.error);
    });
  }
  async function copy() {
    if (!request) return;
    await navigator.clipboard.writeText(request.text);
    setCopied(true);
    setTaken(true);
    setTimeout(() => setCopied(false), 2500);
  }
  function download() {
    if (!request) return;
    const blob = new Blob([request.text], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `job-hunter-request-${company.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${request.id.slice(0, 8)}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
    setTaken(true);
  }

  const factsList = (
    <fieldset className="card space-y-1 max-h-64 overflow-auto">
      <legend className="label px-1">Facts to share ({selected.length}/{facts.length})</legend>
      {hasName && (
        <label className="flex gap-2 text-sm">
          <input type="checkbox" checked={includeContact} onChange={(e) => { const v = e.target.checked; changed(() => setIncludeContact(v)); }} /> Include my name
        </label>
      )}
      {blocks.map((b) => (
        <div key={b.title} className="pt-2">
          <p className="label m-0">{b.title}</p>
          {b.rows.map((r, i) => (
            <div key={i} className={r.heading ? "pt-1.5" : ""}>
              {r.heading && (
                <label className="flex gap-2 text-sm font-semibold">
                  <input type="checkbox" checked={r.heading.ids.every((x) => selected.includes(x))} onChange={() => toggleAll(r.heading!.ids)} />
                  <span>{r.heading.text}</span>
                </label>
              )}
              {r.items.map((f) => (
                <label key={f.id} className={`flex gap-2 text-sm ${r.heading ? "pl-5" : ""}`}>
                  <input type="checkbox" checked={selected.includes(f.id)} onChange={() => toggle(f.id)} />
                  <span>{f.text}</span>
                </label>
              ))}
            </div>
          ))}
        </div>
      ))}
    </fieldset>
  );

  return (
    <div className="space-y-4">
      <ol className="list-decimal pl-5 space-y-1 text-sm">
        <li>Choose which facts to share. Your name is left out unless you include it.</li>
        <li>Create the request, copy it, and paste it into ChatGPT, Claude or Gemini, in the app you already use.</li>
        <li>Paste the whole reply back here. We check it against the facts in that request before you approve anything.</li>
      </ol>
      <p className="hint">Your AI app&apos;s own privacy settings apply to what you paste there. Job Hunter does not send anything to it.</p>
      {foldFacts ? (
        <details>
          <summary className="cursor-pointer text-sm"><span className="link">Choose facts to share</span> <span className="hint">({selected.length} of {facts.length} ticked)</span></summary>
          <div className="mt-2">{factsList}</div>
        </details>
      ) : factsList}

      {!request ? (
        <div className="space-y-2">
          <button type="button" onClick={create} className="btn btn-primary" disabled={selected.length === 0 || creating}>
            {creating ? "Creating…" : "Create request"}
          </button>
          {error && <p className="notice notice-warn" role="alert">{error}</p>}
        </div>
      ) : (
        <div>
          <label htmlFor="pkg" className="label">Request for your AI app</label>
          <textarea id="pkg" readOnly value={request.text} className="textarea font-mono text-xs" style={{ minHeight: "10rem" }} />
          <p className="hint mt-1">Request {request.id.slice(0, 8)}. Changing the facts above needs a new request.</p>
          <div className="flex gap-2 mt-2">
            <button type="button" onClick={copy} className={taken ? "btn" : "btn btn-primary"}>{copied ? "Copied" : "Copy request"}</button>
            <button type="button" onClick={download} className="btn">Download as .txt</button>
          </div>
        </div>
      )}

      <form action={importAction} className="card space-y-3">
        <input type="hidden" name="job_id" value={jobId} />
        {back && <input type="hidden" name="back" value={back} />}
        {next && <input type="hidden" name="next" value={next} />}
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
          <p className="hint mt-1">The reply must include the request_id from a request you created here. Earlier requests stay valid while your profile and this job are unchanged.</p>
        </div>
        <button className={taken ? "btn btn-primary" : "btn"}>Check and import</button>
      </form>
    </div>
  );
}
