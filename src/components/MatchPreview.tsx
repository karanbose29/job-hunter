"use client";

import { captureEvent } from "@/lib/analytics-client";
import Link from "next/link";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { cvFileProblem } from "@/lib/cv/file-check";
import { CV_ACCEPT, CV_FORMATS_LABEL, PREVIEW_MAX_CV_BYTES } from "@/lib/cv/formats";
import type { Preview } from "@/lib/services/match-preview";

const BOARDS: Record<string, string> = { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", smartrecruiters: "SmartRecruiters" };

/**
 * The landing page for visitors: drop a CV, see five open roles. The file goes to one endpoint that
 * reads it in memory; the results live only in this page. `agentReady` is off until candidates can
 * have drafts made for them (by Job Hunter's AI, `hosted`, or on their own key), so the page never offers what is not there yet. `below` is what sits under the CV drop area until
 * results replace it.
 */
export function MatchPreview({ intro, below, agentReady, hosted = false }: { intro: ReactNode; below: ReactNode; agentReady: boolean; hosted?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<{ message: string; limited: boolean } | null>(null);
  const [result, setResult] = useState<Preview | null>(null);

  // The upload area is gone once results show, so focus (and the view) moves to them.
  useEffect(() => {
    if (!result) return;
    window.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [result]);

  async function read(file: File | undefined) {
    if (!file || reading) return;
    const problem = cvFileProblem(file, PREVIEW_MAX_CV_BYTES);
    if (problem) return setError({ message: problem.message, limited: false });
    setError(null);
    setReading(file.name);
    try {
      const body = new FormData();
      body.set("cv", file);
      const res = await fetch("/api/trial/preview", { method: "POST", body });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setResult(data as Preview);
        captureEvent("landing_preview_completed");
      }
      else setError({ message: data?.error ?? "Something went wrong. Try again in a minute.", limited: res.status === 429 });
    } catch {
      setError({ message: "Your CV didn't reach us. Check your connection and try again.", limited: false });
    } finally {
      setReading(null);
      if (input.current) input.current.value = "";
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    void read(e.dataTransfer.files[0]);
  }

  if (result) return <Results result={result} heading={heading} agentReady={agentReady} hosted={hosted} again={() => { setResult(null); setError(null); }} />;

  return (
    <>
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:items-center lg:gap-[72px] pt-4 pb-12 lg:pt-14 lg:pb-14">
      <div>{intro}</div>
      <section aria-labelledby="drop-title" className="space-y-3">
        <div
          className={`dropzone ${over ? "over" : ""}`}
          aria-busy={!!reading}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
          onDrop={onDrop}
        >
          <Icon name="fileUp" size={28} className="text-secondary" />
          <h2 id="drop-title">See 5 open roles that fit your CV</h2>
          <input ref={input} type="file" accept={CV_ACCEPT} aria-label="CV file" className="sr-only" tabIndex={-1} onChange={(e) => void read(e.currentTarget.files?.[0])} />
          <button type="button" className="btn btn-primary btn-lg" disabled={!!reading} onClick={() => input.current?.click()}>
            {reading ? "Finding your matches…" : "Choose your CV"}
          </button>
          <p className="hint" role="status">{reading ? `Reading ${reading} and checking it against open jobs.` : <>Or drop it here. {CV_FORMATS_LABEL}, up to 4 MB. No account needed.</>}</p>
        </div>
        {error && (
          <p className="notice notice-warn" role="alert">
            {error.message} {error.limited && <Link href="/login" className="link">Create a free account</Link>}
          </p>
        )}
        <p className="hint">We read your CV in memory to find these roles, then drop it. <Link href="/privacy" className="link">Privacy</Link></p>
      </section>
    </div>
    {below}
    </>
  );
}

function Results({ result, heading, agentReady, hosted, again }: {
  result: Preview; heading: React.RefObject<HTMLHeadingElement | null>; agentReady: boolean; hosted: boolean; again: () => void;
}) {
  const { extractedSummary: cv, matches, totalCatalogCount, agentPrepPreview } = result;
  const n = matches.length;
  return (
    <div className="grid gap-x-10 gap-y-6 py-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <header className="space-y-3 lg:col-span-2 max-w-3xl">
        <h1 ref={heading} tabIndex={-1} className="outline-none text-balance">
          {n ? `${n} open ${n === 1 ? "role" : "roles"} that ${n === 1 ? "fits" : "fit"} your CV` : "No close matches in today's list"}
        </h1>
        <p className="text-muted">
          {n ? "Picked from" : "We checked"} {totalCatalogCount.toLocaleString("en-IN")} open jobs read from employers&apos; own job boards.{" "}
          {!n && (cv.detectedRoles.length ? "New jobs are added through the day. With an account you can also choose other roles to look for." : "We couldn't find a job title in your CV. With an account you can type the roles you want.")}
        </p>
        <dl className="preview-read">
          {cv.detectedRoles.length > 0 && <div><dt>Roles</dt><dd>{cv.detectedRoles.join(", ")}</dd></div>}
          <div><dt>Location</dt><dd>{cv.locationHint}</dd></div>
          {cv.topSkills.length > 0 && (
            <div><dt>Skills</dt><dd><ul className="flex flex-wrap gap-1.5">{cv.topSkills.map((s) => <li key={s} className="tag">{s}</li>)}</ul></dd></div>
          )}
        </dl>
        <button type="button" className="btn" onClick={again}>Try another CV</button>
      </header>

      {n > 0 && (
        <section aria-label="Matched roles" className="space-y-3">
          <ol className="space-y-3">
            {matches.map((m) => (
              <li key={m.id} className="card space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {/* The employer's page opens only after signing up: the job is then in Jobs, ready to prepare. */}
                    <h2><Link href="/login?from=preview" className="hover:underline">{m.title}<span className="sr-only"> (create a free account to open it)</span></Link></h2>
                    <p className="text-sm text-muted">{[m.company, m.location, BOARDS[m.ats] ? `on ${BOARDS[m.ats]}` : null].filter(Boolean).join(" · ")}</p>
                  </div>
                  <p className="preview-score"><span className="sr-only">Match score </span><strong>{m.score}</strong><span className="hint">/100</span></p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="hint">Why it matches</span>
                  {m.matchReasons.map((r) => <span key={r} className="tag tag-ok">{r}</span>)}
                  {m.toCheck.map((r) => <span key={r} className="tag tag-warn">{r}</span>)}
                </div>
              </li>
            ))}
          </ol>
          <p className="hint">The score adds up role (40), skills the ad mentions (40) and place (20). It is not your chance of being hired.</p>
        </section>
      )}

      <div className={`space-y-6 ${n ? "lg:sticky lg:top-6" : ""}`}>
        {agentPrepPreview && (
          <section className="space-y-1">
            <h2>How an application would start</h2>
            <p>{agentPrepPreview}</p>
          </section>
        )}

        <section className="card space-y-3">
          <h2 className="text-balance">
            {!n ? "Choose your own roles and see every match"
              : agentReady ? `Save these ${n} matches & let your Hunt Agent draft tailored CVs and answers`
              : `Keep these matches and prepare a tailored application for each`}
          </h2>
          <p className="text-sm text-muted">We haven&apos;t kept your CV. After you sign up, add it once more and roles like these, plus new ones as they open, appear in Jobs.</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link href="/login" className="btn btn-primary">Create Free Account</Link>
            <button type="button" className="btn btn-link" onClick={() => document.getElementById("your-own-ai")?.scrollIntoView({ block: "start" })}>{hosted ? "How drafting works" : "How using your own AI works"}</button>
          </div>
        </section>
      </div>
    </div>
  );
}
