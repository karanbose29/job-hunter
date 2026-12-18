"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { suggestSkillsAction, updateSkillsAction } from "@/app/profile/actions";
import { AgreeNotice } from "@/components/hunt/AgreeNotice";
import type { Fact } from "@/lib/profile";
import { addSkills, FEW_SKILLS, isBuiltIn, MAX_SKILL_LENGTH, MAX_SKILLS, NO_SKILL_RULES, SKILL_AREAS, skillsForWork, skillsInCv, type SkillRules } from "@/lib/skills";
import { ListPicker, type ChoiceGroup } from "./ListPicker";
import { SectionHead, SkillsView } from "./ProfileView";

const SHOWN = 12;
const OFFLINE = "Could not reach Job Hunter. Check your connection and try again.";

/** The AI the candidate would use to find skills, as the page names it; null when there is none. */
export type SkillAi = { name: string; hosted: boolean; ask: boolean } | null;

/**
 * Choose skills from the built-in list: those the CV mentions first, then those often asked for in
 * the same kind of work, then every area. Other takes any skill. With an AI, the candidate can also
 * ask it for skills: those its lines name are added for them to check, and others it suggests are
 * offered first in the list, each with its reason.
 */
export function SkillPicker({ id, skills, cvText, work, onChange, startOpen, ai = null, rules = NO_SKILL_RULES }: {
  id: string; skills: string[]; cvText: string; work: string; onChange: (skills: string[]) => void; startOpen?: boolean; ai?: SkillAi;
  /** Skills an admin approved, to look for in the CV as well, and tags to stop offering. */
  rules?: SkillRules;
}) {
  // Worked out once, so lines do not move under the pointer as skills are chosen.
  const [groups, setGroups] = useState<ChoiceGroup[]>(() => {
    const seen = new Set<string>();
    const once = (list: string[]) => list.filter((s) => !seen.has(s) && seen.add(s)).map((name) => ({ name }));
    const fromCv = skillsInCv(cvText, rules);
    return [
      { name: "Mentioned in your CV", choices: once(fromCv) },
      { name: "Often asked for in your kind of work", choices: once(skillsForWork(work, [...skills, ...fromCv]).filter((s) => !fromCv.includes(s)).slice(0, SHOWN)) },
      ...SKILL_AREAS.map((a) => ({ name: a.name, choices: once(a.skills) })),
    ].filter((g) => g.choices.length > 0);
  });
  // The picker keeps its own list, so skills the AI found start a fresh one that has them.
  const [list, setList] = useState({ values: skills, round: 0 });
  const [asking, setAsking] = useState(false);
  const [agreed, setAgreed] = useState(!ai?.ask);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const current = useRef(skills);
  const [count, setCount] = useState(skills.length);
  const change = (next: string[]) => { current.current = next; setCount(next.length); onChange(next); };

  async function find(agree = false) {
    setError(""); setResult("");
    if (ai?.hosted && !agreed && !agree) return setAsking(true);
    setAsking(false);
    setBusy(true);
    const r = await suggestSkillsAction(current.current, { agree }).catch(() => ({ ok: false as const, status: 0, message: OFFLINE }));
    setBusy(false);
    if (!r.ok) {
      if (r.status === 428) { setAgreed(false); setAsking(true); } else { if (agree) setAgreed(true); setError(r.message); }
      return;
    }
    if (agree) setAgreed(true);
    const { found, suggested } = r.skills;
    if (found.length) {
      const next = addSkills(current.current, found.join("\n")).slice(0, MAX_SKILLS);
      change(next);
      setList((l) => ({ values: next, round: l.round + 1 }));
    }
    if (suggested.length) {
      setGroups((g) => [{ name: "Suggested by the AI: choose only the ones you have", choices: suggested.map((s) => ({ name: s.skill, note: s.why })) },
        ...g.filter((x) => !x.name.startsWith("Suggested by the AI"))]);
      if (!found.length) setList((l) => ({ ...l, values: current.current, round: l.round + 1 }));
    }
    setResult(!found.length && !suggested.length ? "The AI found no skills that are not already listed."
      : [found.length ? `Added ${found.length} ${found.length === 1 ? "skill" : "skills"} your lines name. Remove any that do not fit.` : "",
         suggested.length ? `${suggested.length} more ${suggested.length === 1 ? "suggestion is" : "suggestions are"} first in the list, with the reason for each.` : ""].filter(Boolean).join(" "));
  }

  const few = count < FEW_SKILLS;
  return (
    <div className="grid gap-3">
      {ai && (
        <div className={few ? "notice grid gap-2" : "grid gap-2"} data-testid="skills-ai">
          {few && <p className="m-0">{count ? `Only ${count} ${count === 1 ? "skill" : "skills"} so far.` : "No skills yet."} The AI can find more in your CV lines and suggest others to add.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={few && !asking ? "btn btn-primary" : "btn"} disabled={busy} onClick={() => find()}>
              {busy ? "Finding skills…" : few ? "Find skills with AI" : "Suggest skills with AI"}
            </button>
            {asking && <AgreeNotice forSkills onAgree={() => find(true)} onCancel={() => setAsking(false)} />}
          </div>
          {!asking && <p className="hint m-0 text-sm">Sends your headline and experience lines to {ai.name}, without your name, email or phone number. Uses a quarter of a run.</p>}
          {error && <p role="alert" className="m-0 text-sm text-bad">{error}</p>}
          <p role="status" className="m-0 text-sm empty:hidden">{result}</p>
        </div>
      )}
      <ListPicker key={list.round} id={id} label="Skills" groups={groups} initial={list.values} max={MAX_SKILLS} startOpen={startOpen || list.round > 0}
        add={addSkills} listed={isBuiltIn} onChange={change}
        placeholder="Search or choose a skill" otherLabel="Type a skill" chosenLabel="Your skills" hint="Add only skills you have. Each job is checked for these words, and they go in your CV." />
    </div>
  );
}

/** Skills on an approved profile: edit them here and save, without reopening the rest. */
export function SkillsSection({ skills, lines, cvText, work, ai = null, rules = NO_SKILL_RULES }: { skills: string[]; lines: Pick<Fact, "kind" | "text">[]; cvText: string; work: string; ai?: SkillAi; rules?: SkillRules }) {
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
          <SkillPicker id="skills-add" skills={skills} cvText={cvText} work={work} ai={ai} rules={rules} onChange={(s) => { setDraft(s); setError(""); }} startOpen />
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
