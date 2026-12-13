"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { updateSkillsAction } from "@/app/profile/actions";
import type { Fact } from "@/lib/profile";
import { addSkills, MAX_SKILL_LENGTH, MAX_SKILLS, searchSkills, skillsForWork, skillsInCv } from "@/lib/skills";
import { SectionHead, SkillsView } from "./ProfileView";

const SHOWN = 12;

/**
 * Choose skills as tags: the chosen ones, a box to type any skill, and built-in tags to add with a
 * tap. `typed` belongs to the caller, so a skill typed but not yet added is still saved.
 */
export function SkillPicker({ id, skills, typed, cvText, work, onChange, onTyped }: {
  id: string; skills: string[]; typed: string; cvText: string; work: string;
  onChange: (skills: string[]) => void; onTyped: (text: string) => void;
}) {
  const [said, setSaid] = useState("");
  const root = useRef<HTMLDivElement>(null);
  // The button pressed disappears, so focus moves to the one that takes its place.
  const focusNext = useRef<{ group: string; i: number } | null>(null);
  useEffect(() => {
    const f = focusNext.current;
    if (!f) return;
    focusNext.current = null;
    const all = root.current?.querySelectorAll<HTMLElement>(`[data-group="${f.group}"] button`);
    (all?.[Math.min(f.i, all.length - 1)] ?? root.current?.querySelector<HTMLElement>("input"))?.focus();
  });

  const fromCv = useMemo(() => skillsInCv(cvText), [cvText]);
  const full = skills.length >= MAX_SKILLS;
  const have = new Set(skills.map((s) => s.toLowerCase()));
  const open = (list: string[]) => list.filter((s) => !have.has(s.toLowerCase()));
  const found = open(searchSkills(typed)).slice(0, SHOWN);
  const inCv = open(fromCv).slice(0, SHOWN);
  const related = open(skillsForWork(work, [...skills, ...fromCv])).filter((s) => !fromCv.includes(s)).slice(0, SHOWN);

  const add = (text: string) => {
    const next = addSkills(skills, text);
    setSaid(next.length > skills.length ? `Added ${next.slice(skills.length).join(", ")}.` : text.trim() ? "Already in your skills." : "");
    if (next.length > skills.length) onChange(next);
  };
  const type = (text: string) => {
    // A comma finishes a skill, so a pasted list becomes tags straight away.
    const cut = text.lastIndexOf(",");
    if (cut >= 0) add(text.slice(0, cut));
    onTyped(text.slice(cut + 1));
  };
  const addTyped = () => { add(typed); onTyped(""); };

  const pick = (group: string, s: string, i: number) => {
    focusNext.current = { group, i };
    add(s);
    if (group === "found") onTyped("");
  };

  return (
    <div ref={root} className="grid gap-4">
      {skills.length > 0 ? (
        <ul className="flex flex-wrap gap-2 m-0 p-0 list-none" data-group="chosen" aria-label="Your skills">
          {skills.map((s, i) => (
            <li key={s} className="skill-tag">
              <span className="break-words min-w-0">{s}</span>
              <button type="button" aria-label={`Remove ${s}`} onClick={() => { focusNext.current = { group: "chosen", i }; onChange(skills.filter((x) => x !== s)); setSaid(`Removed ${s}.`); }}>
                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-muted m-0">No skills yet.</p>}
      <div>
        <label htmlFor={id} className="label">Add a skill</label>
        <div className="flex gap-2">
          <input id={id} className="input min-w-0 flex-1" value={typed} autoComplete="off" maxLength={2000} enterKeyHint="done" placeholder="Type a skill, or choose one below"
            aria-describedby={`${id}-hint`} onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); addTyped(); } }} />
          <button type="button" className="btn" disabled={!typed.trim()} onClick={() => { addTyped(); root.current?.querySelector("input")?.focus(); }}>Add</button>
        </div>
        <p id={`${id}-hint`} className="hint m-0 mt-1">Add only skills you have. Each job is checked for these words, and they go in your CV.</p>
      </div>
      {full && <p className="m-0 text-sm profile-warn">That is the most you can have ({MAX_SKILLS}). Remove one to add another.</p>}
      {typed.trim() ? <Suggestions group="found" title="Matching skills" list={found} disabled={full} onPick={(s, i) => pick("found", s, i)} /> : (
        <>
          <Suggestions group="cv" title="Mentioned in your CV" list={inCv} disabled={full} onPick={(s, i) => pick("cv", s, i)} />
          <Suggestions group="related" title="Often asked for in your kind of work" list={related} disabled={full} onPick={(s, i) => pick("related", s, i)} />
        </>
      )}
      <p role="status" className="sr-only">{said}</p>
    </div>
  );
}

function Suggestions({ group, title, list, disabled, onPick }: { group: string; title: string; list: string[]; disabled: boolean; onPick: (s: string, i: number) => void }) {
  if (list.length === 0) return null;
  return (
    <div role="group" aria-label={title} data-group={group}>
      <p className="text-[13px] text-muted m-0 mb-1.5">{title}</p>
      <div className="flex flex-wrap gap-2">
        {list.map((s, i) => (
          <button key={s} type="button" className="skill-add" aria-label={`Add ${s}`} disabled={disabled} onClick={() => onPick(s, i)}>
            <span aria-hidden="true">+</span> {s}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Skills on an approved profile: edit them here and save, without reopening the rest. */
export function SkillsSection({ skills, lines, cvText, work }: { skills: string[]; lines: Pick<Fact, "kind" | "text">[]; cvText: string; work: string }) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, start] = useTransition();
  const edit = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const open = draft !== null;
  // Opening goes to the box and closing goes back to Edit.
  useEffect(() => {
    if (open && !wasOpen.current) document.getElementById("skills-add")?.focus();
    if (!open && wasOpen.current) edit.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const close = (done: boolean) => { setDraft(null); setTyped(""); setError(""); setSaved(done); };
  const save = () => {
    if (!draft || saving) return;
    const next = addSkills(draft, typed);
    if (next.some((s) => s.length > MAX_SKILL_LENGTH)) return setError(`Keep each skill under ${MAX_SKILL_LENGTH} characters.`);
    if (next.join("\n") === skills.join("\n")) return close(false);
    start(async () => {
      const res = await updateSkillsAction(next).catch(() => ({ error: "Could not save. Check your connection and try again." }));
      if (res.error) setError(res.error);
      else close(true);
    });
  };

  return (
    <section id="skills" className="profile-sheet pref-sheet min-w-0 scroll-mt-4" aria-labelledby="h-skills">
      <SectionHead id="h-skills" title="Skills" action={open ? null : <button ref={edit} type="button" className="btn" aria-label="Edit skills" onClick={() => { setSaved(false); setDraft(skills); }}>Edit</button>} />
      {open ? (
        <div className="fade-in">
          <SkillPicker id="skills-add" skills={draft} typed={typed} cvText={cvText} work={work} onChange={(s) => { setDraft(s); setError(""); }} onTyped={setTyped} />
          {error && <p role="alert" className="m-0 mt-3 text-sm text-bad">{error}</p>}
          <div className="flex gap-2 mt-4">
            <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save skills"}</button>
            <button type="button" className="btn" disabled={saving} onClick={() => close(false)}>Cancel</button>
          </div>
        </div>
      ) : <SkillsView skills={skills} lines={lines} />}
      <p role="status" className="m-0 mt-2 text-sm text-ok empty:hidden">{saved ? "Skills saved." : ""}</p>
    </section>
  );
}
