"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { applyImprovementAction, previewImprovementAction } from "@/app/profile/actions";
import { AgreeNotice } from "@/components/hunt/AgreeNotice";
import type { ImproveInput, ImprovePreview, Keyword, RoleRef } from "@/lib/services/cv-improve";
import { SectionHead } from "./ProfileView";

type Job = "none" | "new" | "same";
const OFFLINE = "The connection dropped. Check it and try again.";
/** The saved CV, as the Word file every approved profile already offers. */
const CV_FILE = "/cv";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label className="label" htmlFor={id}>{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="hint m-0 mt-1">{hint}</p>}
    </div>
  );
}

/**
 * Improve an approved CV: four short questions, then a before and after of every change, then save
 * and download. `ai` names the AI that can suggest wording, or is null when there is none and the
 * candidate's own words are used; `ask` is true until they have agreed to Job Hunter's AI.
 */
export function ImproveCv({ keywords, current, target, ai, ask }: { keywords: Keyword[]; current: RoleRef | null; target: string; ai: { name: string; hosted: boolean } | null; ask: boolean }) {
  const [step, setStep] = useState<"closed" | "form" | "preview" | "done">("closed");
  const [job, setJob] = useState<Job>("none");
  const [role, setRole] = useState({ company: "", title: "", startDate: "", isCurrent: true, endDate: "", previousRoleEnd: "" });
  const [highlights, setHighlights] = useState("");
  const [ticked, setTicked] = useState<string[]>([]);
  const [otherSkills, setOtherSkills] = useState("");
  const [focus, setFocus] = useState(target);
  const [notes, setNotes] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<"ai" | "own" | "save" | null>(null);
  const [error, setError] = useState("");
  const [seen, setSeen] = useState<{ input: ImproveInput; preview: ImprovePreview } | null>(null);
  const [accept, setAccept] = useState<string[]>([]);
  const [agreed, setAgreed] = useState(!ask);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);
  // Each step replaces the last, so focus goes to its heading.
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    heading.current?.focus();
  }, [step]);

  const set = (change: Partial<typeof role>) => setRole((r) => ({ ...r, ...change }));
  const answers = (): ImproveInput => ({
    recentRole: job === "none" ? null
      : job === "same" && current ? { ...current, startDate: "", isCurrent: true, endDate: "", highlights }
      : { company: role.company, title: role.title, startDate: role.startDate, isCurrent: role.isCurrent, endDate: role.isCurrent ? "" : role.endDate, highlights },
    previousRoleEnd: job === "new" ? role.previousRoleEnd : "",
    newSkills: [...ticked, ...otherSkills.split(/[,\n]/).map((s) => s.trim()).filter(Boolean)],
    targetRoleFocus: focus, extraNotes: notes,
  });

  async function look(useAi: boolean, agree = false) {
    setError("");
    if (useAi && ai?.hosted && !agreed && !agree) return setAsking(true);
    setAsking(false);
    setBusy(useAi ? "ai" : "own");
    const input = answers();
    const r = await previewImprovementAction(input, { useAi, agree }).catch(() => ({ ok: false as const, status: 0, message: OFFLINE }));
    setBusy(null);
    if (!r.ok) {
      if (r.status === 428) { setAgreed(false); setAsking(true); } else { if (agree) setAgreed(true); setError(r.message); }
      return;
    }
    if (agree) setAgreed(true);
    setSeen({ input, preview: r.preview });
    setAccept(r.preview.accepted);
    setStep("preview");
  }

  async function apply() {
    if (!seen) return;
    setError("");
    setBusy("save");
    const r = await applyImprovementAction(seen.input, { baseId: seen.preview.baseId, reply: seen.preview.reply, accept }).catch(() => ({ error: OFFLINE }));
    setBusy(null);
    if (r.error) return setError(r.error);
    setStep("done");
    // The answers are in the CV now; a second update starts from a blank form.
    setJob("none"); setHighlights(""); setTicked([]); setOtherSkills(""); setNotes(""); setSeen(null);
    setRole({ company: "", title: "", startDate: "", isCurrent: true, endDate: "", previousRoleEnd: "" });
    const a = document.createElement("a");
    a.href = CV_FILE;
    a.download = "";
    a.click();
  }

  const problem = error && <p role="alert" className="notice notice-err m-0">{error}</p>;

  if (step === "closed" || step === "done") {
    return (
      <section className="profile-sheet min-w-0" aria-labelledby="h-improve"><div className="py-5 grid gap-3">
        <div>
          <h2 id="h-improve" ref={heading} tabIndex={-1} className="text-[15px] font-semibold">{step === "done" ? "Your CV is updated" : "Is your CV out of date?"}</h2>
          <p className="m-0 text-sm text-muted">{step === "done" ? "The changes are in your profile and the Word file is downloading." : "Answer up to four short questions. You see every change before it is saved."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {step === "done" && <a href={CV_FILE} className="btn">Download DOCX again</a>}
          <button type="button" className="btn" onClick={() => setStep("form")}>{step === "done" ? "Make another update" : "Improve Existing CV"}</button>
        </div>
      </div></section>
    );
  }

  if (step === "preview" && seen) {
    const back = () => { setError(""); setStep("form"); };
    return (
      <section className="profile-sheet min-w-0" aria-labelledby="h-improve"><div className="py-5 grid gap-5">
        <div>
          <h2 id="h-improve" ref={heading} tabIndex={-1} className="text-[15px] font-semibold">Check the changes</h2>
          <p className="m-0 text-sm text-muted">Nothing is saved yet. Untick any wording you do not want, and your own words are kept.</p>
        </div>
        <Changes preview={seen.preview} accept={accept} onAccept={setAccept} />
        {problem}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" disabled={busy !== null || !hasChanges(seen, accept)} onClick={apply}>{busy === "save" ? "Saving…" : "Apply Changes to Profile & Download DOCX"}</button>
          <button type="button" className="btn" disabled={busy !== null} onClick={back}>Back to questions</button>
        </div>
      </div></section>
    );
  }

  const options: [Job, string][] = [["none", "No change to my jobs"], ["new", "I have a job that is not on my CV"], ...(current ? [["same", `New results as ${current.title}, ${current.company}`] as [Job, string]] : [])];
  return (
    <section className="profile-sheet min-w-0" aria-labelledby="h-improve"><div className="py-5">
      <h2 id="h-improve" ref={heading} tabIndex={-1} className="text-[15px] font-semibold">Improve your CV</h2>
      <p className="m-0 text-sm text-muted">Skip any question that does not apply.</p>
      <form className="grid gap-6 mt-4" onSubmit={(e) => { e.preventDefault(); if (!busy) look(!!ai); }}>
        <fieldset className="grid gap-3 min-w-0">
          <legend className="font-semibold mb-2">1. What has changed at work?</legend>
          <div className="grid gap-2">
            {options.map(([v, text]) => (
              <label key={v} className="choice"><input type="radio" name="improve-job" checked={job === v} onChange={() => setJob(v)} /><span className="min-w-0 break-words">{text}</span></label>
            ))}
          </div>
          {job === "new" && (
            <div className="grid gap-3 sm:grid-cols-2 fade-in">
              <Field id="imp-title" label="Job title"><input id="imp-title" className="input" maxLength={80} required value={role.title} onChange={(e) => set({ title: e.target.value })} /></Field>
              <Field id="imp-company" label="Employer"><input id="imp-company" className="input" maxLength={80} required value={role.company} onChange={(e) => set({ company: e.target.value })} /></Field>
              <Field id="imp-start" label="Started"><input id="imp-start" className="input" maxLength={30} required placeholder="Jan 2024" value={role.startDate} onChange={(e) => set({ startDate: e.target.value })} /></Field>
              {!role.isCurrent && <Field id="imp-end" label="Left"><input id="imp-end" className="input" maxLength={30} required placeholder="Mar 2025" value={role.endDate} onChange={(e) => set({ endDate: e.target.value })} /></Field>}
              <label className="flex items-center gap-2 sm:col-span-2 text-sm min-h-8"><input type="checkbox" className="w-[18px] h-[18px]" checked={role.isCurrent} onChange={(e) => set({ isCurrent: e.target.checked })} />I work here now</label>
              {current && (
                <div className="sm:col-span-2">
                  <Field id="imp-prev" label={`When did you leave ${current.company}?`} hint="Your CV shows it as your current job. Leave this blank if you still work there.">
                    <input id="imp-prev" className="input sm:max-w-60" maxLength={30} placeholder="Dec 2023" aria-describedby="imp-prev-hint" value={role.previousRoleEnd} onChange={(e) => set({ previousRoleEnd: e.target.value })} />
                  </Field>
                </div>
              )}
            </div>
          )}
          {job !== "none" && (
            <Field id="imp-results" label="What did you do and achieve there?" hint="One result per line, with numbers where you have them.">
              <textarea id="imp-results" className="textarea ta-grow" maxLength={4000} aria-describedby="imp-results-hint" required={job === "same"} value={highlights} onChange={(e) => setHighlights(e.target.value)} />
            </Field>
          )}
        </fieldset>

        <fieldset className="grid gap-3 min-w-0">
          <legend className="font-semibold mb-1">2. Which of these skills do you have?</legend>
          {keywords.length > 0 && (
            <>
              <p className="hint m-0">{keywords.some((k) => k.jobs) ? "Jobs matched to you ask for these, and your CV does not mention them." : "These are often asked for in your kind of work, and your CV does not mention them."} Tick only the ones you have.</p>
              <div className="flex flex-wrap gap-2">
                {keywords.map((k) => (
                  <label key={k.skill} className="choice items-center !gap-2 !py-1.5">
                    <input type="checkbox" className="!mt-0" checked={ticked.includes(k.skill)} onChange={(e) => setTicked((t) => (e.target.checked ? [...t, k.skill] : t.filter((x) => x !== k.skill)))} />
                    <span>{k.skill}{k.jobs > 0 && <span className="hint"> in {k.jobs} {k.jobs === 1 ? "job" : "jobs"}</span>}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          <Field id="imp-skills" label="Other new skills or tools" hint="Separate them with commas.">
            <input id="imp-skills" className="input" maxLength={600} aria-describedby="imp-skills-hint" value={otherSkills} onChange={(e) => setOtherSkills(e.target.value)} />
          </Field>
        </fieldset>

        {ai && (
          <fieldset className="min-w-0">
            <legend className="font-semibold mb-1">3. What role are you aiming for?</legend>
            <Field id="imp-focus" label="Role and field" hint="This guides the wording only. It is not written into your CV.">
              <input id="imp-focus" className="input" maxLength={200} placeholder="Senior Product Manager, Fintech" aria-describedby="imp-focus-hint" value={focus} onChange={(e) => setFocus(e.target.value)} />
            </Field>
          </fieldset>
        )}

        <fieldset className="min-w-0">
          <legend className="font-semibold mb-1">{ai ? "4" : "3"}. Anything else to add?</legend>
          <Field id="imp-notes" label="Certifications, promotions, or numbers for earlier work" hint="One per line. Name the employer if it is about an earlier job.">
            <textarea id="imp-notes" className="textarea ta-grow" maxLength={4000} aria-describedby="imp-notes-hint" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </fieldset>

        {problem}
        {asking && <AgreeNotice forCv onAgree={() => look(true, true)} onCancel={() => setAsking(false)} />}
        <div aria-live="polite" className={busy === "ai" ? "space-y-2" : "sr-only"}>
          {busy === "ai" && <><div className="hunt-progress" aria-hidden="true" /><p className="hint m-0">Rewording your lines. This usually takes under a minute.</p></>}
        </div>
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            <button className={asking ? "btn" : "btn btn-primary"} disabled={busy !== null}>{busy ? "Working…" : ai ? "Improve wording and show changes" : "Show changes"}</button>
            {ai && <button type="button" className="btn" disabled={busy !== null} onClick={(e) => { if (e.currentTarget.form?.reportValidity()) look(false); }}>Use my own words</button>}
            <button type="button" className="btn" disabled={busy !== null} onClick={() => { setError(""); setAsking(false); setStep("closed"); }}>Cancel</button>
          </div>
          {ai && (
            <p className="hint m-0">
              Improving the wording sends your experience lines, skills and these answers to {ai.name}, without your name, email or phone number, and uses a quarter of a run.{" "}
              <Link href="/privacy" className="underline">Privacy notice</Link>
            </p>
          )}
        </div>
      </form>
    </div></section>
  );
}

function hasChanges({ input, preview }: { input: ImproveInput; preview: ImprovePreview }, accept: string[]) {
  return accept.length > 0 || !!input.recentRole || preview.addedSkills.length > 0 || preview.addedCertifications.length > 0;
}

/** Every change, so nothing is saved unseen. */
function Changes({ preview: p, accept, onAccept }: { preview: ImprovePreview; accept: string[]; onAccept: (keys: string[]) => void }) {
  const nothing = !p.addedRoles.length && !p.updatedBullets.length && !p.addedSkills.length && !p.addedCertifications.length;
  // Lines that go in as typed, with no suggestion to choose.
  const offered = p.updatedBullets.flatMap((b) => [b.after, ...b.before.split("\n")]);
  return (
    <>
      {nothing && <p className="m-0">There is nothing to change. Your lines are already clear, or the suggestions were not safe to use.</p>}
      {p.addedRoles.map((r) => {
        const asTyped = r.lines.filter((l) => !offered.includes(l));
        return (
          <div key={r.title + r.company}>
            <SectionHead id="imp-role" title={r.existing ? "New results" : "New job"} />
            <p className="m-0 font-semibold break-words">{r.title}</p>
            <p className="m-0 text-sm text-muted break-words">{[r.company, r.dates].filter(Boolean).join(", ")}</p>
            {asTyped.length > 0 && <><p className="hint m-0 mt-2">Added as you wrote them:</p><ul className="list-disc pl-[18px] grid gap-1">{asTyped.map((l, i) => <li key={i} className="break-words">{l}</li>)}</ul></>}
          </div>
        );
      })}
      {p.updatedBullets.length > 0 && (
        <div>
          <SectionHead id="imp-wording" title="Suggested wording" />
          <ul className="grid gap-3 m-0 p-0 list-none">
            {p.updatedBullets.map((b) => (
              <li key={b.key} className="border border-border rounded-md p-3 grid gap-2">
                <p className="hint m-0 break-words">{b.role}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0"><p className="label">Before</p><p className="m-0 text-muted whitespace-pre-line break-words">{b.before}</p></div>
                  <div className="min-w-0"><p className="label">After</p><p className="m-0 break-words">{b.after}</p></div>
                </div>
                {b.notes.length > 0 && <p className="hint m-0 break-words">Uses your note: {b.notes.join("; ")}</p>}
                {b.warnings.map((w) => <p key={w} className="m-0 text-sm profile-warn">Check first: {w}</p>)}
                <label className="flex items-center gap-2 text-sm font-medium min-h-8 w-fit">
                  <input type="checkbox" className="w-[18px] h-[18px]" checked={accept.includes(b.key)} onChange={(e) => onAccept(e.target.checked ? [...accept, b.key] : accept.filter((k) => k !== b.key))} />
                  Use this wording<span className="sr-only">: {b.after}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.addedSkills.length > 0 && <div><SectionHead id="imp-new-skills" title="New skills" /><p className="m-0 break-words">{p.addedSkills.join(", ")}</p></div>}
      {p.addedCertifications.length > 0 && <div><SectionHead id="imp-certs" title="New certifications" /><ul className="list-disc pl-[18px] m-0">{p.addedCertifications.map((c) => <li key={c} className="break-words">{c}</li>)}</ul></div>}
      {(p.unplaced.length > 0 || p.reminders.length > 0 || p.leftOut > 0) && (
        <div className="notice notice-warn grid gap-1">
          {p.unplaced.length > 0 && <div><p className="m-0">We could not tell where these notes belong, so they are not in your CV. Add them with Edit on your profile:</p><ul className="list-disc pl-[18px] m-0">{p.unplaced.map((n, i) => <li key={i} className="break-words">{n}</li>)}</ul></div>}
          {p.reminders.map((r) => <p key={r} className="m-0">{r}</p>)}
          {p.leftOut > 0 && <p className="m-0">{p.leftOut === 1 ? "One suggestion was" : `${p.leftOut} suggestions were`} left out because your own words did not support {p.leftOut === 1 ? "it" : "them"}.</p>}
        </div>
      )}
    </>
  );
}
