"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { buildCvAction, importCvReplyAction, readCvFileAction } from "@/app/profile/build/actions";
import { cvFileProblem } from "@/lib/cv/file-check";
import { CV_ACCEPT, CV_FORMATS_LABEL } from "@/lib/cv/formats";
import { cvDate, MAX_ACHIEVEMENTS, MAX_PASTE_CHARS, MAX_ROLES, MIN_PASTE_CHARS } from "@/lib/cv/intake";
import type { BuildRoute, CvBuildState, HandoffReason } from "@/lib/services/cv-generate";
import { CvHandoff } from "./CvHandoff";

type Role = { key: number; title: string; company: string; location: string; start: string; end: string; current: boolean; notes: string };
type Achievement = { text: string; role: number };

const STEPS = ["The job you want", "Your work history", "Your best results", "Education and certifications", "Your skills"];
const blankRole = (key: number, current = false): Role => ({ key, title: "", company: "", location: "", start: "", end: "", current, notes: "" });

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="hint mt-1">{hint}</p>}
    </div>
  );
}

/**
 * Builds a CV in one of two ways: five short questions, one at a time, or text pasted from LinkedIn
 * or an old CV. Nothing is sent to an AI until the candidate presses Build, and the page says which
 * AI will get it. What they typed stays on the page if a build fails.
 */
export function CvWizard({ state, lastCv }: { state: CvBuildState; lastCv: string | null }) {
  const router = useRouter();
  const [mode, setMode] = useState<"guided" | "text">("guided");
  const [step, setStep] = useState(0);
  const [fullName, setFullName] = useState(state.fullName);
  const [targetRole, setTargetRole] = useState("");
  const [roles, setRoles] = useState<Role[]>([blankRole(0, true)]);
  const nextKey = useRef(1);
  const [achievements, setAchievements] = useState<Achievement[]>(Array.from({ length: MAX_ACHIEVEMENTS }, () => ({ text: "", role: 0 })));
  const [education, setEducation] = useState("");
  const [certifications, setCertifications] = useState("");
  const [skills, setSkills] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"build" | "file" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false); // the AI failed, so the other routes are offered
  const [asking, setAsking] = useState(false);
  const [agreed, setAgreed] = useState(state.agreed);
  const [handoff, setHandoff] = useState<{ reason: HandoffReason; text: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const file = useRef<HTMLInputElement>(null);

  // The next question replaces this one, so focus moves to its heading.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = false;
  }, [step, mode, handoff]);

  const started = !!(targetRole || text || skills || education || roles.some((r) => r.title || r.notes));
  const done = useRef(false);
  useEffect(() => {
    if (!started) return;
    const onLeave = (e: BeforeUnloadEvent) => { if (!done.current) e.preventDefault(); };
    addEventListener("beforeunload", onLeave);
    return () => removeEventListener("beforeunload", onLeave);
  }, [started]);

  const free = state.hosted && state.used === 0;
  const engine = free ? "Google's Gemini" : state.ownEngine;

  const intake = () => mode === "text"
    ? { mode, fullName, targetRole, text }
    : {
      mode, fullName, targetRole,
      roles: roles.map(({ title, company, location, start, end, current, notes }) => ({ title, company, location, start, end: current ? "Present" : end, notes })),
      achievements: achievements.filter((a) => a.text.trim()).map((a) => ({ text: a.text, role: Math.min(a.role, roles.length - 1) })),
      education, certifications, skills,
    };

  function problem(): string | null {
    if (!fullName.trim() && (mode === "text" || step === 0)) return "Add your name. It goes at the top of your CV.";
    if (mode === "text") {
      if (text.trim().length < MIN_PASTE_CHARS) return "Paste more of your profile: your experience, with job titles and dates.";
      if (text.trim().length > MAX_PASTE_CHARS) return `This is ${text.trim().length.toLocaleString("en-IN")} characters. Keep it under ${MAX_PASTE_CHARS.toLocaleString("en-IN")} by removing what your CV does not need.`;
      return null;
    }
    if (step === 1) {
      for (const [i, r] of roles.entries()) {
        const job = roles.length > 1 ? `Job ${i + 1}: ` : "";
        if (!r.title.trim()) return `${job}Add a job title.`;
        if (!r.company.trim()) return `${job}Add the company.`;
        const start = cvDate(r.start);
        if (!start || start === "Present") return `${job}Write the start date like Jan 2021 or 2021.`;
        if (!r.current && !cvDate(r.end)) return `${job}Write the end date like Jan 2023 or 2023, or tick "I work here now".`;
        if (!r.notes.trim()) return `${job}Add a few words about what you did.`;
      }
    }
    return null;
  }

  function go(to: number) {
    const p = to > step ? problem() : null;
    setError(p);
    if (p) return;
    moved.current = true;
    setStep(to);
  }

  async function build(route: BuildRoute, agree = false) {
    const p = problem();
    setError(p);
    setFailed(false);
    if (p) return;
    const ask = route === "auto" && free && !agreed && !agree;
    setAsking(ask);
    if (ask) return;
    setBusy("build");
    const r = await buildCvAction(intake(), route, agree).catch(() => null);
    if (agree) setAgreed(true); // the agreement is kept even when the build fails
    if (r?.ok && r.value.status === "built") {
      done.current = true;
      router.push(`/profile?ok=${encodeURIComponent("Your CV is drafted. Check every line, then approve it. After that, download it in Word from the menu at the top right.")}`);
      return;
    }
    setBusy(null);
    if (r?.ok && r.value.status === "handoff") {
      moved.current = true;
      setHandoff({ reason: r.value.reason, text: r.value.text });
      return;
    }
    setError(r && !r.ok ? r.error : "Something went wrong. Please try again.");
    setFailed(!r || (!r.ok && r.status === 422));
  }

  async function readFile(f: File | undefined) {
    if (!f) return;
    const bad = cvFileProblem(f);
    setError(bad?.message ?? null);
    if (!bad) {
      setBusy("file");
      const body = new FormData();
      body.set("cv", f);
      const r = await readCvFileAction(body).catch(() => null);
      setBusy(null);
      if (r?.ok) setText(r.value);
      else setError(r ? r.error : "Your file did not reach us. Check your connection and try again.");
    }
    if (file.current) file.current.value = "";
  }

  const setRole = (key: number, change: Partial<Role>) => setRoles((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));
  function removeRole(i: number) {
    setRoles((rs) => rs.filter((_, n) => n !== i));
    // Results stay with the job they were given to; those of the removed job go to the first one.
    setAchievements((as) => as.map((a) => ({ ...a, role: a.role === i ? 0 : a.role > i ? a.role - 1 : a.role })));
  }

  if (handoff) {
    return (
      <CvHandoff
        heading={heading} reason={handoff.reason} request={handoff.text} canUseFree={free}
        onBack={() => { moved.current = true; setHandoff(null); }}
        onImport={async (reply) => {
          const r = await importCvReplyAction(intake(), reply).catch(() => null);
          if (!r?.ok) return r ? r.error : "Something went wrong. Please try again.";
          done.current = true;
          router.push(`/profile?ok=${encodeURIComponent("Your CV is drafted. Check every line, then approve it. After that, download it in Word from the menu at the top right.")}`);
          return null;
        }}
      />
    );
  }

  const name = (
    <Field id="cv-name" label="Your name" hint="Goes at the top of your CV. It is not sent to the AI.">
      <input id="cv-name" className="input" autoComplete="name" value={fullName} maxLength={200} onChange={(e) => setFullName(e.target.value)} aria-describedby="cv-name-hint" />
    </Field>
  );
  const target = (
    <Field id="cv-target" label={mode === "text" ? "The job you want, with its level (optional)" : "Job title and level"} hint="For example: Senior product manager, fintech. It decides what comes first. It is not written in your CV.">
      <input id="cv-target" className="input" value={targetRole} maxLength={200} onChange={(e) => setTargetRole(e.target.value)} aria-describedby="cv-target-hint" />
    </Field>
  );

  const last = mode === "text" || step === STEPS.length - 1;
  const buildBar = (
    <div className="space-y-3">
      {engine ? (
        <p className="hint m-0">
          Building sends what you entered here to {free ? <>Job Hunter&apos;s AI, {engine}</> : <>{engine}, on your own key</>}, without your name, email, phone number and links.{" "}
          <Link href={free ? "/privacy#job-hunter-ai" : "/privacy"} className="link" target="_blank">Privacy notice</Link>
        </p>
      ) : (
        <p className="hint m-0">
          {state.used > 0 && "Your free build is used. "}You can {state.used > 0 ? "still rebuild" : "build"} at no cost with your own ChatGPT, Claude or Gemini: we give you a request to paste there, and you paste the reply back.
        </p>
      )}
      {asking && (
        <div role="group" aria-labelledby="cv-agree" className="notice space-y-2">
          <p id="cv-agree" className="font-medium">Before your first draft</p>
          <p>Job Hunter&apos;s AI is Google&apos;s Gemini. To write your CV we send it the work history, results, skills and other text you entered here. We take out your name, email, phone number and links. Google does not use this to improve its products.</p>
          <p>Agreeing also turns on Job Hunter&apos;s AI for preparing applications. You can turn it off in Settings.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" autoFocus onClick={() => build("auto", true)}>Agree and build</button>
            {state.ownEngine && <button type="button" className="btn" onClick={() => build("own")}>Use my own AI key</button>}
            <button type="button" className="btn" onClick={() => build("app")}>Use my own AI app</button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <form
      className="space-y-5" noValidate aria-busy={busy !== null}
      onSubmit={(e) => { e.preventDefault(); if (busy) return; if (last) void build("auto"); else go(step + 1); }}
    >
      <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy !== null}>
        <legend className="label">How do you want to start?</legend>
        {([["guided", "Answer five questions", "Best if you have no CV yet."], ["text", "Paste LinkedIn or an old CV", "Best if it is already written somewhere."]] as const).map(([m, title, sub]) => (
          <label key={m} className="choice">
            <input type="radio" name="mode" checked={mode === m} onChange={() => { setMode(m); setError(null); setAsking(false); setFailed(false); }} />
            <span><strong className="block font-medium">{title}</strong><span className="hint">{sub}</span></span>
          </label>
        ))}
      </fieldset>

      <fieldset className="card space-y-4 min-w-0" disabled={busy !== null}>
        {mode === "text" ? (
          <>
            <h2 ref={heading} tabIndex={-1}>Your profile text</h2>
            {name}
            {target}
            <Field id="cv-text" label="About, experience and skills" hint={`Copy these parts of your LinkedIn profile and paste them here, or read them from a file. ${CV_FORMATS_LABEL}, up to 5 MB. The file is kept privately with your other CVs.`}>
              <textarea id="cv-text" className="textarea" style={{ minHeight: "14rem" }} value={text} onChange={(e) => setText(e.target.value)} aria-describedby="cv-text-hint" />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={file} type="file" accept={CV_ACCEPT} className="sr-only" tabIndex={-1} aria-label="CV file" onChange={(e) => void readFile(e.currentTarget.files?.[0])} />
              <button type="button" className="btn" onClick={() => file.current?.click()}>{busy === "file" ? "Reading your file…" : "Read from a file"}</button>
              {lastCv && <button type="button" className="btn" onClick={() => setText(lastCv)}>Use the CV I uploaded</button>}
              <span className="hint" aria-live="polite">{text ? `${text.trim().length.toLocaleString("en-IN")} of ${MAX_PASTE_CHARS.toLocaleString("en-IN")} characters` : ""}</span>
            </div>
          </>
        ) : (
          <>
            <div>
              <p className="hint m-0">Question {step + 1} of {STEPS.length}</p>
              <h2 ref={heading} tabIndex={-1}>{STEPS[step]}</h2>
            </div>
            {step === 0 && <>{name}{target}</>}
            {step === 1 && (
              <>
                {roles.map((r, i) => (
                  <fieldset key={r.key} className={`space-y-3 min-w-0 ${i ? "border-t border-border pt-4" : ""}`}>
                    <legend className="sr-only">Job {i + 1}</legend>
                    <div className="flex items-center justify-between gap-2">
                      <p className="m-0 font-medium" aria-hidden="true">{i === 0 ? "Your latest job" : `Job ${i + 1}`}</p>
                      {roles.length > 1 && <button type="button" className="btn btn-link" onClick={() => removeRole(i)}>Remove<span className="sr-only"> job {i + 1}</span></button>}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field id={`t${r.key}`} label="Job title"><input id={`t${r.key}`} className="input" maxLength={80} value={r.title} onChange={(e) => setRole(r.key, { title: e.target.value })} /></Field>
                      <Field id={`c${r.key}`} label="Company"><input id={`c${r.key}`} className="input" maxLength={80} value={r.company} onChange={(e) => setRole(r.key, { company: e.target.value })} /></Field>
                      <Field id={`s${r.key}`} label="Started"><input id={`s${r.key}`} className="input" maxLength={20} placeholder="Jan 2021" value={r.start} onChange={(e) => setRole(r.key, { start: e.target.value })} /></Field>
                      <Field id={`e${r.key}`} label="Ended"><input id={`e${r.key}`} className="input" maxLength={20} placeholder={r.current ? "" : "Mar 2023"} disabled={r.current} value={r.current ? "Present" : r.end} onChange={(e) => setRole(r.key, { end: e.target.value })} /></Field>
                      <label className="flex items-center gap-2 text-sm sm:col-start-2"><input type="checkbox" checked={r.current} onChange={(e) => setRole(r.key, { current: e.target.checked })} /> I work here now</label>
                    </div>
                    <Field id={`l${r.key}`} label="City (optional)"><input id={`l${r.key}`} className="input" maxLength={60} value={r.location} onChange={(e) => setRole(r.key, { location: e.target.value })} /></Field>
                    <Field id={`n${r.key}`} label="What did you do?" hint="Rough notes are fine, one thing on each line. Include team sizes, tools and numbers where you know them.">
                      <textarea id={`n${r.key}`} className="textarea" maxLength={3000} value={r.notes} onChange={(e) => setRole(r.key, { notes: e.target.value })} aria-describedby={`n${r.key}-hint`} />
                    </Field>
                  </fieldset>
                ))}
                {roles.length < MAX_ROLES && <button type="button" className="btn" onClick={() => setRoles((rs) => [...rs, blankRole(nextKey.current++)])}>Add an earlier job</button>}
              </>
            )}
            {step === 2 && (
              <>
                <p className="hint m-0">Up to three, each with a number if you have one. For example: Cut onboarding time from 9 days to 4. Leave them empty if nothing fits.</p>
                {achievements.map((a, i) => {
                  const set = (change: Partial<Achievement>) => setAchievements((as) => as.map((x, n) => (n === i ? { ...x, ...change } : x)));
                  return (
                    <div key={i} className="space-y-2">
                      <Field id={`a${i}`} label={`Result ${i + 1}`}><textarea id={`a${i}`} className="textarea ta-grow" style={{ minHeight: "2.75rem" }} rows={2} maxLength={500} value={a.text} onChange={(e) => set({ text: e.target.value })} /></Field>
                      {roles.length > 1 && (
                        <Field id={`ar${i}`} label="In which job?">
                          <select id={`ar${i}`} className="select" value={Math.min(a.role, roles.length - 1)} onChange={(e) => set({ role: Number(e.target.value) })}>
                            {roles.map((r, n) => <option key={r.key} value={n}>{r.title}, {r.company}</option>)}
                          </select>
                        </Field>
                      )}
                    </div>
                  );
                })}
              </>
            )}
            {step === 3 && (
              <>
                <Field id="cv-edu" label="Education" hint="One on each line, like: MBA, IIM Kozhikode, 2015 - 2017. Used exactly as you write it.">
                  <textarea id="cv-edu" className="textarea" maxLength={2000} value={education} onChange={(e) => setEducation(e.target.value)} aria-describedby="cv-edu-hint" />
                </Field>
                <Field id="cv-cert" label="Certifications (optional)" hint="One on each line.">
                  <textarea id="cv-cert" className="textarea" maxLength={2000} value={certifications} onChange={(e) => setCertifications(e.target.value)} aria-describedby="cv-cert-hint" />
                </Field>
              </>
            )}
            {step === 4 && (
              <Field id="cv-skills" label="Skills and tools" hint="Separate them with commas. List only what you could talk about in an interview.">
                <textarea id="cv-skills" className="textarea" maxLength={3000} value={skills} onChange={(e) => setSkills(e.target.value)} aria-describedby="cv-skills-hint" />
              </Field>
            )}
          </>
        )}
      </fieldset>

      {last && buildBar}
      <div aria-live="polite" className="space-y-2">
        {error && <p role="alert" className="notice notice-err">{error}{failed && free && " Your free build was not used."}</p>}
        {busy === "build" && <><div className="hunt-progress" aria-hidden="true" /><p className="hint">Writing your CV from what you entered. This usually takes under a minute.</p></>}
      </div>
      <div className="flex flex-wrap gap-2">
        {mode === "guided" && step > 0 && <button type="button" className="btn" disabled={busy !== null} onClick={() => go(step - 1)}>Back</button>}
        {!asking && <button className="btn btn-primary" disabled={busy !== null}>{!last ? "Next" : busy === "build" ? "Building…" : engine ? "Build my CV" : "Create the request"}</button>}
        {failed && !asking && <button type="button" className="btn" disabled={busy !== null} onClick={() => build("app")}>Use my own AI app instead</button>}
      </div>
    </form>
  );
}
