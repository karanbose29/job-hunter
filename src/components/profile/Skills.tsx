"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { updateSkillsAction } from "@/app/profile/actions";
import type { Fact } from "@/lib/profile";
import { addSkills, isBuiltIn, MAX_SKILL_LENGTH, MAX_SKILLS, SKILL_AREAS, skillsForWork, skillsInCv } from "@/lib/skills";
import { ListPicker, type ChoiceGroup } from "./ListPicker";
import { SectionHead, SkillsView } from "./ProfileView";

const SHOWN = 12;

/**
 * Choose skills from the built-in list: those the CV mentions first, then those often asked for in
 * the same kind of work, then every area. Other takes any skill.
 */
export function SkillPicker({ id, skills, cvText, work, onChange, startOpen }: {
  id: string; skills: string[]; cvText: string; work: string; onChange: (skills: string[]) => void; startOpen?: boolean;
}) {
  // Worked out once, so lines do not move under the pointer as skills are chosen.
  const [groups] = useState<ChoiceGroup[]>(() => {
    const seen = new Set<string>();
    const once = (list: string[]) => list.filter((s) => !seen.has(s) && seen.add(s)).map((name) => ({ name }));
    const fromCv = skillsInCv(cvText);
    return [
      { name: "Mentioned in your CV", choices: once(fromCv) },
      { name: "Often asked for in your kind of work", choices: once(skillsForWork(work, [...skills, ...fromCv]).filter((s) => !fromCv.includes(s)).slice(0, SHOWN)) },
      ...SKILL_AREAS.map((a) => ({ name: a.name, choices: once(a.skills) })),
    ].filter((g) => g.choices.length > 0);
  });
  return (
    <ListPicker id={id} label="Skills" groups={groups} initial={skills} max={MAX_SKILLS} startOpen={startOpen}
      add={addSkills} listed={isBuiltIn} onChange={onChange}
      placeholder="Search or choose a skill" otherLabel="Type a skill" chosenLabel="Your skills" hint="Add only skills you have. Each job is checked for these words, and they go in your CV." />
  );
}

/** Skills on an approved profile: edit them here and save, without reopening the rest. */
export function SkillsSection({ skills, lines, cvText, work }: { skills: string[]; lines: Pick<Fact, "kind" | "text">[]; cvText: string; work: string }) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, start] = useTransition();
  const edit = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const open = draft !== null;
  // Opening goes to the list (ListPicker) and closing goes back to Edit.
  useEffect(() => {
    if (!open && wasOpen.current) edit.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const close = (done: boolean) => { setDraft(null); setError(""); setSaved(done); };
  const save = () => {
    if (!draft || saving) return;
    const next = draft;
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
          <label htmlFor="skills-add" className="sr-only">Add a skill</label>
          <SkillPicker id="skills-add" skills={skills} cvText={cvText} work={work} onChange={(s) => { setDraft(s); setError(""); }} startOpen />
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
