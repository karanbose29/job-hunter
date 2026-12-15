"use client";

import { useEffect, useRef, useState } from "react";
import type { Fact, Preferences, ProfileData } from "@/lib/profile";
import { cvTextOf } from "@/lib/skills";
import { composeEducation, composeRole, describeRole, educationFields, groupEducation, groupExperience, isDatesLine, roleFields, sectionOf, tidyDate, type EducationFields, type RoleFields } from "@/lib/profile-display";
import { PREF_FIELDS, PrefInput } from "./PrefInputs";
import { SkillPicker } from "./Skills";
import { EducationView, RoleRow, SectionHead, SkillsView } from "./ProfileView";

/**
 * The draft profile, read like a CV with each section edited in place, one at a time: each role in
 * Experience opens on its own, and roles can be moved. A section's Save saves the whole draft
 * without leaving the page; its Cancel puts back what was there when it was opened. Everything
 * lives in one form that posts the same fields `saveDraftAction` has always read. Visible controls
 * carry no `name`: the hidden inputs below are what is sent.
 */

// `role`: a line of a role heading; `start`: the first line of one, so roles that follow one another stay apart.
type Line = { key: number; kind: Fact["kind"]; text: string; role?: boolean; start?: boolean };
type Sec = "about" | "summary" | "experience" | "education" | "skills" | "prefs";
type Check = { level: "block" | "warn" | "info"; text: string; sec: Sec; field?: string };

const FORM_ID = "profile-form";

// Consecutive heading lines form one role; lines before the first heading have no role.
function editGroups(ls: Line[]) {
  const out: { head: Line[]; lines: Line[] }[] = [];
  for (const l of ls) {
    if (l.role) {
      // A heading's later lines join it, even with a line about the employer between them.
      const cur = out[out.length - 1];
      if (!l.start && cur?.head.length) cur.head.push(l);
      else out.push({ head: [l], lines: [] });
    } else {
      if (!out.length) out.push({ head: [], lines: [] });
      out[out.length - 1].lines.push(l);
    }
  }
  return out;
}
let nextKey = 0;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const YEARS = Array.from({ length: new Date().getFullYear() - 1959 }, (_, i) => String(new Date().getFullYear() - i));
type RoleForm = RoleFields & { now: boolean };
const blankRole = (): RoleForm => ({ title: "", company: "", city: "", from: "", to: "", now: false });
const toForm = (texts: string[]): RoleForm => { const f = roleFields(texts); return { ...f, now: !!f.from && !f.to }; };
/** "Sep 2010" → [7, 2010] for comparing; a year alone counts from its start. */
const when = (d: string) => { const [a, b] = d.split(" "); return b ? Number(b) * 12 + MONTHS.indexOf(a) : Number(a) * 12; };

/** A month (optional) and a year, as two lists, so every date is written the same way. */
function MonthYear({ id, label, value, onChange, disabled, invalid, describedBy }: {
  id: string; label: string; value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean; describedBy?: string;
}) {
  const start = tidyDate(value).split(" ");
  const [month, setMonth] = useState(start.length === 2 ? start[0] : "");
  const [year, setYear] = useState(start.length === 2 ? start[1] : start[0]);
  const send = (m: string, y: string) => { setMonth(m); setYear(y); onChange(y ? (m ? `${m} ${y}` : y) : m); };
  return (
    <fieldset className="m-0 p-0 border-0 min-w-0" disabled={disabled}>
      <legend className="label">{label}</legend>
      <div className="grid grid-cols-2 gap-2">
        <select id={`${id}-month`} className="select" aria-label={`${label} month`} value={month} onChange={(e) => send(e.target.value, year)}>
          <option value="">Month</option>
          {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select id={`${id}-year`} className="select" aria-label={`${label} year`} value={year} aria-invalid={invalid || undefined} aria-describedby={describedBy}
          onChange={(e) => send(month, e.target.value)}>
          <option value="">Year</option>
          {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
    </fieldset>
  );
}

function Icon({ level }: { level: Check["level"] }) {
  const color = level === "block" ? "var(--bad)" : level === "warn" ? "var(--warn-ink)" : "var(--muted)";
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" className="mt-0.5 shrink-0">
      <circle cx="12" cy="12" r="9" />
      {level === "block" ? <path d="M15 9l-6 6M9 9l6 6" /> : level === "warn" ? <path d="M12 8v5M12 16h.01" /> : <path d="M12 11v5M12 8h.01" />}
    </svg>
  );
}

export function ProfileEditor({ data, prefs: initialPrefs, warnings, version, fromCv, hasApproved, action, quietSave, discardAction, replaceCv }: {
  data: ProfileData;
  prefs: Preferences;
  warnings: string[];
  version: number;
  fromCv: boolean;
  hasApproved: boolean;
  action: (formData: FormData) => Promise<void>;
  quietSave: (formData: FormData) => Promise<{ error?: string }>;
  discardAction: () => Promise<void>;
  replaceCv: React.ReactNode;
}) {
  const [about, setAbout] = useState({
    full_name: data.full_name, headline: data.headline, location: data.location, email: data.email, phone: data.phone,
    years: data.years_experience === null ? "" : String(data.years_experience),
  });
  const [skills, setSkills] = useState(data.skills);
  const [lines, setLines] = useState<Line[]>(() => {
    // Mark the lines that make up each role heading; while editing, they stay headings even if their text changes.
    const groups = groupExperience(data.facts);
    const heads = new Set(groups.flatMap((g) => g.head));
    const starts = new Set(groups.map((g) => g.head[0]).filter(Boolean));
    return data.facts.map((f) => ({ key: nextKey++, kind: f.kind, text: f.text, role: heads.has(f), start: starts.has(f) }));
  });
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [prefs, setPrefs] = useState(initialPrefs);
  const [editing, setEditing] = useState<Sec | null>(null);
  // In Experience: the role open for editing (the key of its first heading line, or "none" for
  // lines not under a role).
  const [role, setRole] = useState<number | "none" | null>(null);
  // What the page held when the open section was opened, for Cancel.
  const [before, setBefore] = useState<{ about: typeof about; skills: string[]; lines: Line[]; removed: Set<number>; dirty: boolean } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const expRef = useRef<HTMLElement>(null);
  const [saveTick, setSaveTick] = useState(0);
  const [saved, setSaved] = useState<{ sec: Sec; text: string; error?: boolean; done?: string } | null>(null);
  // A role being dragged by its handle: from and to are places among the roles; `on` once it has moved enough to count.
  const [drag, setDrag] = useState<{ from: number; to: number; y: number; on: boolean } | null>(null);
  // The lines before the last move, for Undo; and which role's ⋯ menu is open.
  const [beforeMove, setBeforeMove] = useState<Line[] | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  // The open role's heading as fields, and the education entries as fields, while they are edited.
  const [roleForm, setRoleForm] = useState<RoleForm | null>(null);
  const [eduForm, setEduForm] = useState<(EducationFields & { key: number; kind: Fact["kind"] })[] | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [errField, setErrField] = useState<string | null>(null);
  const [discard, setDiscard] = useState(false);
  // Where focus goes after the next render (a field, an Edit button, an Undo link).
  const focusRef = useRef<string | null>(null);
  const setFocusTarget = (selector: string) => { focusRef.current = selector; };
  const [dirty, setDirty] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [sending, setSending] = useState<"save" | "approve" | null>(null);
  const sendingRef = useRef(false);

  const kept = lines.filter((l) => !removed.has(l.key) && l.text.trim());
  const yearsFlag = warnings.some((w) => /years/i.test(w));

  const checks: Check[] = [];
  if (!about.full_name.trim()) checks.push({ level: "block", text: "Add your name.", sec: "about", field: "full_name" });
  if (kept.length === 0 && skills.length === 0) checks.push({ level: "block", text: "Add at least one experience line or skill.", sec: "experience" });
  for (const w of warnings) {
    checks.push({ level: "warn", text: w, sec: /years/i.test(w) ? "about" : /skill/i.test(w) ? "skills" : "experience", field: /years/i.test(w) ? "years" : undefined });
  }
  const groups = editGroups(kept.filter((l) => sectionOf(l.kind) === "experience"));
  if (groups.length > 0 && groups.some((g) => g.head.length === 0)) {
    checks.push({ level: "warn", text: "Some experience lines are not under a role. Add the role they belong to.", sec: "experience" });
  }
  if (kept.length > 0 && skills.length === 0 && !warnings.some((w) => /skill/i.test(w))) {
    checks.push({ level: "warn", text: "No skills yet. Add your key skills.", sec: "skills", field: "skills" });
  }
  if (!prefs.desired_roles.trim()) checks.push({ level: "block", text: "Choose the roles you want. They decide which jobs you see.", sec: "prefs", field: "desired_roles" });
  if (!prefs.locations.trim()) checks.push({ level: "block", text: "Choose where you want to work.", sec: "prefs", field: "locations" });
  const toCheck = checks.filter((c) => c.level !== "info").length;

  // Warn before leaving with unsaved edits; a save or approval clears the flag first.
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => { if (!sendingRef.current) e.preventDefault(); };
    addEventListener("beforeunload", onLeave);
    return () => removeEventListener("beforeunload", onLeave);
  }, [dirty]);

  useEffect(() => {
    if (!focusRef.current) return;
    // " || " separates choices, tried in order.
    const el = focusRef.current.split(" || ").map((q) => document.querySelector<HTMLElement>(q)).find(Boolean);
    focusRef.current = null;
    if (el) { el.focus(); el.scrollIntoView({ block: "center" }); }
  });

  useEffect(() => {
    if (!saveTick || !formRef.current) return;
    const sec = saved?.sec ?? "about";
    let live = true;
    sendingRef.current = true;
    quietSave(new FormData(formRef.current)).then((res) => {
      if (!live) return;
      if (res.error) setSaved({ sec, text: res.error, error: true });
      else { setSaved({ sec, text: saved?.done ?? "Saved." }); setDirty(false); }
    }, () => live && setSaved({ sec, text: "We couldn't reach Job Hunter. Your changes are still here: try again.", error: true }))
      .finally(() => { sendingRef.current = false; });
    return () => { live = false; };
    // Only a new Save sends; `saved` is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveTick]);

  useEffect(() => {
    if (!drag && menu === null) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDrag(null); };
    const onDown = (e: PointerEvent) => { if (menu !== null && !(e.target as Element).closest?.(`#menu-${menu}, #more-${menu}`)) setMenu(null); };
    addEventListener("keydown", onKey);
    addEventListener("pointerdown", onDown);
    return () => { removeEventListener("keydown", onKey); removeEventListener("pointerdown", onDown); };
  }, [drag, menu]);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setDrawer(false); setFocusTarget("#checks-toggle"); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [drawer]);

  const touch = () => setDirty(true);
  const keyOf = (g: { head: Line[] }) => g.head[0]?.key ?? "none";
  const groupsNow = () => editGroups(lines.filter((l) => sectionOf(l.kind) === "experience"));
  const open = (sec: Sec, field?: string, which?: number | "none") => {
    if (sec === "prefs") {
      setDrawer(false);
      setFocusTarget(field ? `#pf-${field}` : "#looking-for");
      return;
    }
    // Experience opens one role: the lines not under a role if there are any, else the first.
    const pick = sec !== "experience" ? null : which ?? (groupsNow()[0] ? keyOf(groupsNow()[0]) : null);
    if (sec === "experience" && pick === null) return;
    setBefore({ about, skills, lines, removed, dirty });
    setEditing(sec);
    setRole(pick);
    setSaved(null);
    setFormErr(null);
    setErrField(null);
    setBeforeMove(null);
    if (sec === "experience" && typeof pick === "number") {
      const g = groupsNow().find((x) => keyOf(x) === pick);
      setRoleForm(toForm(g ? g.head.map((h) => h.text).filter((t) => t.trim()) : []));
    } else setRoleForm(null);
    if (sec === "education") {
      const edu = lines.filter((l) => sectionOf(l.kind) === "education" && l.text.trim());
      setEduForm(groupEducation(edu.map((l) => l.text)).filter((e) => e.text || e.sub).map((e) => ({
        ...educationFields(e), key: nextKey++,
        kind: edu.find((l) => (e.text && l.text.startsWith(e.text)) || (e.sub && l.text.startsWith(e.sub)))?.kind ?? "education",
      })));
    } else setEduForm(null);
    setMenu(null);
    setDrawer(false);
    const box = sec === "experience" ? `[data-role="${pick}"]` : `[data-sec="${sec}"]`;
    setFocusTarget(field ? `#pf-${field}` : `${box} input:not([type=hidden]), ${box} textarea, ${box} select`);
  };
  // The upload form sits closed at the foot of the page: open it and go to its first button.
  const openReplaceCv = () => {
    const box = document.querySelector<HTMLDetailsElement>("#replace-cv details");
    if (!box) return;
    box.open = true;
    setDrawer(false);
    const choose = box.querySelector<HTMLElement>("form button[type=button]");
    choose?.scrollIntoView({ block: "center" });
    choose?.focus({ preventScroll: true });
  };
  const editId = (sec: Sec) => sec === "experience" && typeof role === "number" ? `#edit-role-${role}` : `#edit-${sec}`;
  const close = (sec: Sec) => {
    const back = editId(sec);
    setBefore(null);
    setEditing(null);
    setRole(null);
    // A role that was removed or emptied has no Edit button left: go to the section instead.
    setFocusTarget(`${back} || #add-role`);
  };
  const save = (sec: Sec) => {
    let back: string | null = null;
    if (sec === "experience" && typeof role === "number" && roleForm) {
      const g = groupsNow().find((x) => keyOf(x) === role);
      const gone = !g || g.head.every((h) => removed.has(h.key));
      if (!gone) {
        const done = finishRole(lines, g);
        if (!done) return;
        setLines(done.lines);
        // Back to this role's Edit button, which now carries the new first line's key.
        back = `#edit-role-${done.key} || #add-role`;
      }
    }
    if (sec === "education" && eduForm) {
      // A month needs a year, and an entry cannot end before it starts.
      const noYear = (d: string) => d.trim() !== "" && !/\d{4}/.test(d);
      const bad = eduForm.find((e) => noYear(e.from) || noYear(e.to) || (/\d{4}/.test(e.from) && /\d{4}/.test(e.to) && when(tidyDate(e.to)) < when(tidyDate(e.from))));
      if (bad) {
        const field = noYear(bad.from) ? `edu-from-${bad.key}-year` : `edu-to-${bad.key}-year`;
        setFormErr(noYear(bad.from) || noYear(bad.to) ? "Choose a year to go with the month." : "The end year is before the start year.");
        setErrField(field); setFocusTarget(`#${field}`); return;
      }
      const made = eduForm.filter((e) => e.institution.trim() || e.qualification.trim())
        .map((e): Line => ({ key: nextKey++, kind: e.kind, text: composeEducation({ ...e, from: tidyDate(e.from), to: tidyDate(e.to) }) }));
      setLines((ls) => {
        const at = ls.findIndex((l) => sectionOf(l.kind) === "education");
        const others = ls.filter((l) => sectionOf(l.kind) !== "education");
        const place = at < 0 ? others.length : ls.slice(0, at).filter((l) => sectionOf(l.kind) !== "education").length;
        return [...others.slice(0, place), ...made, ...others.slice(place)];
      });
      touch();
    }
    setFormErr(null);
    setErrField(null);
    setLines((ls) => ls.filter((l) => !removed.has(l.key) && l.text.trim()));
    setRemoved(new Set());
    close(sec);
    if (back) setFocusTarget(back);
    setSaved({ sec, text: "Saving…" });
    setSaveTick((t) => t + 1); // sent once the hidden inputs hold the new lines
  };
  /** The open role's fields checked and written back as its heading lines; null, with the problem shown, if they are not right. */
  const finishRole = (ls: Line[], g: { head: Line[] }, first = ""): { lines: Line[]; key: number } | null => {
    if (!roleForm) return null;
    const f: RoleFields = { ...roleForm, from: tidyDate(roleForm.from), to: roleForm.now ? "" : tidyDate(roleForm.to) };
    const problem = !roleForm.title.trim() ? ["Add the job title.", "role-title"] : !roleForm.company.trim() ? ["Add the company.", "role-company"]
      : !f.from || !/\d{4}/.test(f.from) ? ["Choose the year you started.", "role-from-year"]
      : !roleForm.now && (!f.to || !/\d{4}/.test(f.to)) ? ["Choose the year you left, or tick I work here now.", "role-to-year"]
      : f.to && when(f.to) < when(f.from) ? ["The end date is before the start date.", "role-to-year"] : null;
    if (problem) { setFormErr(first + problem[0]); setErrField(problem[1]); setFocusTarget(`#${problem[1]}`); return null; }
    const made = composeRole(f).map((text, i): Line => ({ key: nextKey++, kind: "experience", text, role: true, start: i === 0 }));
    const heads = new Set(g.head.map((h) => h.key));
    const at = ls.findIndex((l) => heads.has(l.key));
    return { lines: [...ls.slice(0, at).filter((l) => !heads.has(l.key)), ...made, ...ls.slice(at).filter((l) => !heads.has(l.key))], key: made[0].key };
  };
  /**
   * Start a new role from a line of the open one: that line becomes its title, and a "Company | City" line and a
   * line of dates just below it, if there are, become the rest of its heading. The open role is kept first.
   */
  const startRoleAt = (g: { head: Line[]; lines: Line[] }, line: Line) => {
    let ls = lines;
    if (g.head.length) {
      const done = finishRole(lines, g, "Finish this role first. ");
      if (!done) return;
      ls = done.lines;
    }
    const after = g.lines.slice(g.lines.indexOf(line) + 1).filter((l) => !removed.has(l.key));
    const company = after.slice(0, 2).find((l) => l.text.includes("|"));
    const dates = after.slice(0, 3).find((l) => isDatesLine(l.text));
    const heading = new Set([company?.key, dates?.key]);
    ls = ls.map((l) => (l.key === line.key ? { ...l, role: true, start: true } : heading.has(l.key) ? { ...l, role: true, start: false } : l));
    setLines(ls);
    setRole(line.key);
    setRoleForm(toForm([line.text, company?.text ?? "", dates?.text ?? ""].filter(Boolean)));
    setFormErr(null);
    setErrField(null);
    setSaved({ sec: "experience", text: "A new role starts from that line. Check its details, then save." });
    touch();
    setFocusTarget("#role-title");
  };
  const cancel = (sec: Sec) => {
    const b = before;
    if (b) { setAbout(b.about); setSkills(b.skills); setLines(b.lines); setRemoved(b.removed); setDirty(b.dirty); }
    close(sec);
  };
  const setLine = (key: number, text: string) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, text } : l))); touch(); };
  const remove = (key: number) => { setRemoved((s) => new Set(s).add(key)); touch(); setFocusTarget(`#undo-${key}`); };
  const undo = (key: number) => { setRemoved((s) => { const n = new Set(s); n.delete(key); return n; }); setFocusTarget(`#line-${key}`); };
  const insertAfter = (afterKey: number | null, ...add: Line[]) => {
    setLines((ls) => {
      const i = afterKey === null ? ls.length - 1 : ls.findIndex((l) => l.key === afterKey);
      return [...ls.slice(0, i + 1), ...add, ...ls.slice(i + 1)];
    });
    touch();
    setFocusTarget(`#line-${add[0].key}`);
  };
  const insertBefore = (beforeKey: number, ...add: Line[]) => {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.key === beforeKey);
      return [...ls.slice(0, i), ...add, ...ls.slice(i)];
    });
    touch();
    setFocusTarget(`#line-${add[0].key}`);
  };
  const addRole = () => {
    const head: Line = { key: nextKey++, kind: "experience", text: "", role: true, start: true };
    open("experience", undefined, head.key); // remembers the page before the new role, for Cancel
    insertAfter(lastOf("experience"), head, { key: nextKey++, kind: "experience", text: "" });
    setRoleForm(blankRole());
    setFocusTarget("#role-title");
  };
  const lastOf = (sec: ReturnType<typeof sectionOf>) => {
    const found = lines.filter((l) => sectionOf(l.kind) === sec).at(-1);
    return found ? found.key : null;
  };

  const editButton = (sec: Sec, label: string) =>
    editing === sec ? null : <button type="button" id={`edit-${sec}`} className="btn" aria-label={label} onClick={() => open(sec)}>Edit</button>;
  // One section is open at a time, so its Save and Cancel need no more name than that.
  const doneBar = (sec: Sec) => (
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" className="btn btn-primary" onClick={() => save(sec)}>Save</button>
      <button type="button" className="btn" onClick={() => cancel(sec)}>Cancel</button>
    </div>
  );
  const savedNote = (sec: Sec) => saved?.sec === sec && editing !== sec ? (
    <p className={`text-sm m-0 mb-1 flex flex-wrap items-center gap-x-2 ${saved.error ? "text-bad" : "text-muted"}`} role={saved.error ? "alert" : "status"}>
      {saved.text}
      {sec === "experience" && beforeMove && !saved.error && saved.text !== "Saving…" && <button type="button" id="undo-move" className="btn-link p-0" onClick={undoMove}>Undo</button>}
    </p>
  ) : null;

  // Experience as roles. A group's key is its first heading line's key; lines not under a role come first, as "none".
  /** Move a role to another place among the roles. Other sections' lines keep their places. */
  const moveRole = (from: number, to: number) => {
    setLines((ls) => {
      const gs = editGroups(ls.filter((l) => sectionOf(l.kind) === "experience"));
      const fixed = gs[0] && gs[0].head.length === 0 ? 1 : 0; // lines not under a role stay first
      if (from < fixed || to < fixed || to >= gs.length || from === to) return ls;
      const [g] = gs.splice(from, 1);
      gs.splice(to, 0, g);
      const order = gs.flatMap((x) => [...x.head, ...x.lines]);
      let i = 0;
      return ls.map((l) => (sectionOf(l.kind) === "experience" ? order[i++] : l));
    });
    touch();
  };
  const expGroups = editGroups(lines.filter((l) => sectionOf(l.kind) === "experience"));
  const first = expGroups[0] && expGroups[0].head.length === 0 ? 1 : 0; // lines not under a role stay first
  const canMove = editing === null && expGroups.length - first > 1;
  /** While dragging: the role under the pointer becomes the place it would go. Near the window's edges, the page scrolls. */
  const dragTo = (y: number) => {
    if (!drag) return;
    if (!drag.on && Math.abs(y - drag.y) < 6) return;
    if (y < 60) scrollBy(0, -14); else if (y > innerHeight - 60) scrollBy(0, 14);
    const rows = [...(expRef.current?.querySelectorAll<HTMLElement>("[data-move]") ?? [])];
    let to = drag.to;
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      const at = Number(row.dataset.move);
      if (at < first) continue;
      if (y >= r.top && y < r.bottom) to = at;
    }
    const tops = rows.filter((row) => Number(row.dataset.move) >= first);
    if (tops.length && y < tops[0].getBoundingClientRect().top) to = first;
    if (tops.length && y >= tops[tops.length - 1].getBoundingClientRect().bottom) to = expGroups.length - 1;
    if (!drag.on || to !== drag.to) setDrag({ ...drag, to, on: true });
  };
  const dropRole = (name: string) => {
    const d = drag;
    setDrag(null);
    if (!d?.on || d.to === d.from) return;
    moveAndSave(d.from, d.to, name, d.to === first ? "to the top" : d.to === expGroups.length - 1 ? "to the bottom" : `to place ${d.to - first + 1}`);
  };

  /** Move a role and save the new order at once; Undo puts it back. */
  const moveAndSave = (from: number, to: number, name: string, place: string) => {
    if (from === to) return;
    setBeforeMove(lines);
    moveRole(from, to);
    setMenu(null);
    setSaved({ sec: "experience", text: "Saving…", done: `Moved ${name} ${place}.` });
    setSaveTick((t) => t + 1);
  };
  const undoMove = () => {
    if (!beforeMove) return;
    setLines(beforeMove);
    setBeforeMove(null);
    touch();
    setSaved({ sec: "experience", text: "Saving…", done: "Put back as it was." });
    setSaveTick((t) => t + 1);
    setFocusTarget("#add-role");
  };

  const lineRow = (line: Line, label: string, splitFrom?: { head: Line[]; lines: Line[] }) => {
    if (removed.has(line.key)) {
      return (
        <p key={line.key} className="text-sm text-muted m-0 py-2 flex items-center gap-2" role="status">
          Line removed. <button type="button" id={`undo-${line.key}`} className="btn-link" onClick={() => undo(line.key)}>Undo</button>
        </p>
      );
    }
    return (
      <div key={line.key} className="profile-line">
        <label htmlFor={`line-${line.key}`} className="sr-only">{label}</label>
        <textarea id={`line-${line.key}`} className="textarea ta-grow" rows={1} value={line.text} onChange={(e) => setLine(line.key, e.target.value)} />
        <span className="flex gap-2 justify-self-end">
          {splitFrom && line.text.trim() && (
            <button type="button" className="btn px-2.5" aria-label={`Start a new role here: ${line.text.slice(0, 40)}`} title="Start a new role here" onClick={() => startRoleAt(splitFrom, line)}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
            </button>
          )}
          <button type="button" className="btn" aria-label={`Remove: ${line.text.slice(0, 40) || "empty line"}`} onClick={() => remove(line.key)}>Remove</button>
        </span>
      </div>
    );
  };

  const linesOf = (sec: ReturnType<typeof sectionOf>) => lines.filter((l) => sectionOf(l.kind) === sec);
  const shown = (sec: ReturnType<typeof sectionOf>) => kept.filter((l) => sectionOf(l.kind) === sec);

  const checkList = (
    checks.length === 0 ? <p className="hint m-0">Nothing left to check.</p> : (
      <ul className="grid gap-2.5 text-sm list-none m-0 p-0">
        {checks.map((c, i) => (
          <li key={i} className="flex gap-2">
            <Icon level={c.level} />
            <span>{c.text}<button type="button" className="btn-link block p-0 min-h-7 text-left" onClick={() => open(c.sec, c.field)}>{c.level === "block" ? "Fix" : "Go to it"}</button></span>
          </li>
        ))}
      </ul>
    )
  );

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    const intent = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "approve" ? "approve" : "save";
    if (intent === "approve") {
      const stop = checks.filter((c) => c.level === "block");
      if (stop.length) {
        e.preventDefault();
        setBlocked(stop.map((c) => c.text).join(" "));
        setDrawer(false);
        setFocusTarget("#profile-blocked");
        return;
      }
    }
    sendingRef.current = true;
    setSending(intent);
  }

  const actions = (bar: boolean) => (
    <>
      <button form={FORM_ID} name="intent" value="approve" className={`btn btn-primary ${bar ? "" : "w-full justify-center py-2"}`} disabled={!!sending}>
        {sending === "approve" ? "Approving…" : "Approve profile"}
      </button>
      {!bar && (
        <button form={FORM_ID} name="intent" value="save" className="btn w-full justify-center py-2" disabled={!!sending}>
          {sending === "save" ? "Saving…" : "Save draft"}
        </button>
      )}
    </>
  );

  return (
    <div className="grid gap-8 min-[960px]:grid-cols-[minmax(0,1fr)_280px] min-[960px]:gap-10 pb-24 min-[960px]:pb-0">
      <div className="min-w-0 grid gap-4 content-start">
        {blocked && checks.some((c) => c.level === "block") && <p id="profile-blocked" tabIndex={-1} role="alert" className="notice notice-err m-0">{blocked}</p>}
        <form ref={formRef} id={FORM_ID} action={action} onSubmit={onSubmit} className="grid gap-4"
          // Enter in a one-line field would press the first button, which approves the profile.
          onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault(); }}>
          {/* What is sent: the same fields the server action has always read. */}
          <input type="hidden" name="full_name" value={about.full_name} />
          <input type="hidden" name="headline" value={about.headline} />
          <input type="hidden" name="location" value={about.location} />
          <input type="hidden" name="email" value={about.email} />
          <input type="hidden" name="phone" value={about.phone} />
          <input type="hidden" name="years_experience" value={about.years} />
          <input type="hidden" name="skills" value={skills.join(", ")} />
          <input type="hidden" name="fact_count" value={kept.length} />
          {kept.map((l, i) => (
            <span key={l.key} hidden>
              <input type="hidden" name={`fact_kind_${i}`} value={l.kind} />
              <input type="hidden" name={`fact_text_${i}`} value={l.text} />
            </span>
          ))}
          <input type="hidden" name="new_fact_kind" value="experience" />
          <input type="hidden" name="new_facts" value="" />
          <input type="hidden" name="desired_roles" value={prefs.desired_roles} />
          <input type="hidden" name="locations" value={prefs.locations} />
          <input type="hidden" name="work_arrangement" value={prefs.work_arrangement} />
          <input type="hidden" name="salary_preference" value={prefs.salary_preference} />
          <input type="hidden" name="notice_period" value={prefs.notice_period} />

          <section id="looking-for" className="profile-sheet pref-sheet scroll-mt-4" aria-labelledby="h-prefs">
            <SectionHead id="h-prefs" title="What you are looking for" />
            <p className="hint m-0 mb-3">Roles and locations are required. Choose from each list, or choose Other to type your own.</p>
            <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
              {PREF_FIELDS.map((f) => (
                <div key={f.key} className={f.key === "work_arrangement" || f.key === "notice_period" ? "" : "col-span-full"}>
                  {f.key === "salary_preference" ? <p className="label">{f.label}, a year</p> : <label htmlFor={`pf-${f.key}`} className="label">{f.label}</label>}
                  <PrefInput field={f} id={`pf-${f.key}`} value={prefs[f.key]} locations={prefs.locations} onChange={(v) => { setPrefs((p) => ({ ...p, [f.key]: v }) as Preferences); touch(); }} />
                </div>
              ))}
            </div>
          </section>
          <section className="profile-sheet pref-sheet" aria-labelledby="h-skills" data-sec="skills">
            <SectionHead id="h-skills" title="Skills" action={editButton("skills", "Edit skills")} />
            {savedNote("skills")}
            {editing === "skills" ? (
              <div className="fade-in">
                <SkillPicker id="pf-skills" skills={skills} cvText={cvTextOf({ headline: about.headline, facts: kept })} work={`${prefs.desired_roles} ${about.headline}`}
                  onChange={(s) => { setSkills(s); touch(); }} />
                {linesOf("skills").length > 0 && <div className="grid gap-2 mt-3">{linesOf("skills").map((l) => lineRow(l, "Skill statement"))}</div>}
                {doneBar("skills")}
              </div>
            ) : <SkillsView skills={skills} lines={shown("skills")} />}
          </section>

          <div className="profile-sheet">
          <div className="py-5 flex justify-between items-start gap-4" data-sec="about">
            {editing === "about" ? (
              <div className="fade-in w-full">
                <h2 className="text-[15px] font-semibold mb-3">About you</h2>
                <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
                  {([["full_name", "Full name", "name"], ["headline", "Headline (e.g. Product Manager, B2B SaaS)", "organization-title"], ["location", "Current city", "address-level2"], ["email", "Email (optional)", "email"], ["phone", "Phone (optional)", "tel"]] as const).map(([k, label, ac]) => (
                    <div key={k}>
                      <label htmlFor={`pf-${k}`} className="label">{label}</label>
                      <input id={`pf-${k}`} className="input" autoComplete={ac} value={about[k]} onChange={(e) => { setAbout({ ...about, [k]: e.target.value }); touch(); }} />
                    </div>
                  ))}
                  <div>
                    <label htmlFor="pf-years" className="label">Years of experience</label>
                    <input id="pf-years" className="input" type="number" min={0} max={60} step={0.1} inputMode="decimal" aria-describedby="pf-years-hint"
                      value={about.years} onChange={(e) => { setAbout({ ...about, years: e.target.value }); touch(); }} />
                    <p id="pf-years-hint" className={`hint mt-1 ${yearsFlag ? "profile-warn" : ""}`}>
                      {yearsFlag ? "Added up from the dates in your CV. Check it, or leave it blank if unsure." : "Leave blank if you are not sure."}
                    </p>
                  </div>
                </div>
                {doneBar("about")}
              </div>
            ) : (
              <>
                <div className="min-w-0">
                  {savedNote("about")}
                  <p className="hint m-0">
                    Draft {version}{fromCv ? ", read from your CV" : ", filled in by hand"}
                    {hasApproved ? ". Your approved version stays in use until you approve this one." : ""}
                  </p>
                  <h1 className="mt-0.5 text-[26px] leading-tight break-words">{about.full_name || <span className="text-muted">Your name</span>}</h1>
                  <p className="m-0 text-base">{about.headline || <span className="text-muted">No headline yet</span>}</p>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-sm text-muted">
                    {about.location && <span>{about.location}</span>}
                    {about.years === "" ? <span>Years of experience not set</span>
                      : yearsFlag ? <span className="profile-flag">{about.years} years, check this</span> : <span>{about.years} years</span>}
                    {about.email && <span className="break-all">{about.email}</span>}
                    {about.phone && <span>{about.phone}</span>}
                  </div>
                </div>
                {editButton("about", "Edit about you")}
              </>
            )}
          </div>

          {(shown("summary").length > 0 || editing === "summary") && (
            <section className="profile-sec" aria-labelledby="h-summary" data-sec="summary">
              <SectionHead id="h-summary" title="Summary" action={editButton("summary", "Edit summary")} />
              {savedNote("summary")}
              {editing === "summary" ? (
                <div className="fade-in grid gap-2">
                  {linesOf("summary").map((l) => lineRow(l, "Summary line"))}
                  {doneBar("summary")}
                </div>
              ) : shown("summary").map((l) => <p key={l.key} className="m-0">{l.text}</p>)}
            </section>
          )}

          <section className="profile-sec" aria-labelledby="h-experience" data-sec="experience" ref={expRef}>
            <SectionHead id="h-experience" title="Experience" action={editing === "experience" ? null : (
              <button type="button" id="add-role" className="btn" onClick={addRole}>Add role</button>
            )} />
            {savedNote("experience")}
            {canMove && <p className="hint mt-0 mb-1">Drag a role by ⠿ to change the order your CV lists them in.</p>}
            {groups.length === 0 && editing !== "experience" ? <p className="text-muted m-0">No roles yet.</p> : (
              expGroups.map((g, i) => {
                const k = keyOf(g);
                const view = { role: g.head.length ? describeRole(g.head.filter((h) => !removed.has(h.key)).map((h) => h.text)) : null, lines: g.lines.filter((l) => !removed.has(l.key) && l.text.trim()).map((l) => l.text) };
                const label = view.role ? [view.role.title, view.role.where].filter(Boolean).join(", ") || "this role" : "lines not under a role";
                if (editing === "experience" && role === k) return (
                  <div key={k} data-role={k} className="fade-in border border-border/60 rounded-lg p-3 my-3">
                    {saved?.sec === "experience" && <p className="text-sm text-muted m-0 mb-2" role="status">{saved.text}</p>}
                    {g.head.length > 0 && g.head.every((h) => removed.has(h.key)) ? (
                      <p className="m-0 flex flex-wrap items-center gap-2" role="status">This role will be removed when you save.
                        <button type="button" className="btn-link" onClick={() => { setRemoved((s) => { const n = new Set(s); for (const l of [...g.head, ...g.lines]) n.delete(l.key); return n; }); setFocusTarget("#role-title"); }}>Undo</button>
                      </p>
                    ) : g.head.length > 0 && roleForm ? (
                      <div className="grid gap-3 grid-cols-2">
                        {([["title", "Job title", "e.g. Head of Operations", "col-span-2"], ["company", "Company", "", "col-span-2 sm:col-span-1"], ["city", "City (optional)", "", "col-span-2 sm:col-span-1"]] as const).map(([k2, label2, ph, span]) => (
                          <div key={k2} className={span}>
                            <label htmlFor={`role-${k2}`} className="label">{label2}</label>
                            <input id={`role-${k2}`} className="input" placeholder={ph} value={roleForm[k2]} maxLength={120}
                              aria-invalid={errField === `role-${k2}` || undefined} aria-describedby={errField === `role-${k2}` ? "role-err" : undefined}
                              onChange={(e) => { setRoleForm({ ...roleForm, [k2]: e.target.value }); touch(); }} />
                          </div>
                        ))}
                        <div className="col-span-2 sm:col-span-1">
                          <MonthYear id="role-from" label="From" value={roleForm.from} invalid={errField === "role-from-year"} describedBy={errField === "role-from-year" ? "role-err" : undefined}
                            onChange={(v) => { setRoleForm((f) => f && { ...f, from: v }); touch(); }} />
                        </div>
                        <div className="col-span-2 sm:col-span-1">
                          <MonthYear id="role-to" label="To" value={roleForm.to} disabled={roleForm.now} invalid={errField === "role-to-year"} describedBy={errField === "role-to-year" ? "role-err" : undefined}
                            onChange={(v) => { setRoleForm((f) => f && { ...f, to: v }); touch(); }} />
                          <label className="flex items-center gap-2 mt-2 text-sm">
                            <input type="checkbox" id="role-now" checked={roleForm.now} onChange={(e) => { setRoleForm((f) => f && { ...f, now: e.target.checked }); touch(); }} />
                            I work here now
                          </label>
                        </div>
                        {formErr && <p id="role-err" className="notice notice-err m-0 col-span-2" role="alert">{formErr}</p>}
                      </div>
                    ) : <p className="hint m-0">These lines are not under a role. Add the role they belong to, or remove them.</p>}
                    {g.head.length === 0 && <button type="button" className="btn-link mt-2" onClick={() => { const head: Line = { key: nextKey++, kind: "experience", text: "", role: true, start: true }; insertBefore(g.lines[0].key, head); setRole(head.key); setRoleForm(blankRole()); setFocusTarget("#role-title"); }}>Add the role they belong to</button>}
                    <p className="label mt-4 mb-1">What you did</p>
                    <div className="grid gap-2">{g.lines.map((l) => lineRow(l, "What you did", g))}</div>
                    <p className="hint mt-2 mb-0">If a line here is really the title of another role, press <span aria-hidden="true">(+)</span><span className="sr-only">Start a new role here</span> beside it.</p>
                    <div className="flex flex-wrap gap-x-4">
                      <button type="button" className="btn-link mt-2" onClick={() => insertAfter((g.lines.at(-1) ?? g.head.at(-1))!.key, { key: nextKey++, kind: "experience", text: "" })}>Add a line</button>
                      <button type="button" className="btn-link mt-2" onClick={() => { setRemoved((s) => { const n = new Set(s); for (const l of [...g.head, ...g.lines]) n.add(l.key); return n; }); touch(); }}>Remove {g.head.length ? "this role" : "these lines"}</button>
                    </div>
                    {doneBar("experience")}
                  </div>
                );
                if (view.lines.length === 0 && !view.role) return null;
                const movable = canMove && g.head.length > 0;
                const last = expGroups.length - 1;
                const dragging = drag?.on && drag.from === i;
                const target = drag?.on && drag.to === i && drag.from !== i ? (drag.to < drag.from ? "drop-before" : "drop-after") : "";
                return (
                  <RoleRow key={k} group={view} data-move={i} className={`${dragging ? "is-dragging" : ""} ${target}`}>
                    {editing === null && (
                      <span className="flex items-start gap-1 shrink-0">
                        {movable && (
                          <span aria-hidden="true" className="drag-handle" title="Drag to move"
                            onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setMenu(null); setDrag({ from: i, to: i, y: e.clientY, on: false }); }}
                            onPointerMove={(e) => dragTo(e.clientY)}
                            onPointerUp={() => dropRole(label)}
                            onPointerCancel={() => setDrag(null)}>⠿</span>
                        )}
                        {movable && (
                          <span className="relative">
                            <button type="button" id={`more-${k}`} className="btn px-2" aria-label={`Move ${label}`} aria-haspopup="menu" aria-expanded={menu === k}
                              onClick={() => { setMenu(menu === k ? null : k as number); setFocusTarget(`#menu-${k} [role=menuitem]:not(:disabled)`); }}>⋯</button>
                            {menu === k && (
                              <span id={`menu-${k}`} role="menu" aria-label={`Move ${label}`} className="role-menu"
                                onKeyDown={(e) => {
                                  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)")];
                                  const at = items.indexOf(document.activeElement as HTMLButtonElement);
                                  if (e.key === "Escape") { e.preventDefault(); setMenu(null); setFocusTarget(`#more-${k}`); }
                                  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus(); }
                                }}>
                                {([["Move to top", first], ["Move up", i - 1], ["Move down", i + 1], ["Move to bottom", last]] as const).map(([text, to]) => (
                                  <button key={text} type="button" role="menuitem" className="role-menu-item" disabled={to < first || to > last || to === i}
                                    onClick={() => { moveAndSave(i, to, label, to === first ? "to the top" : to === last ? "to the bottom" : text === "Move up" ? "up" : "down"); setFocusTarget(`#more-${k}`); }}>{text}</button>
                                ))}
                              </span>
                            )}
                          </span>
                        )}
                        <button type="button" id={`edit-role-${k}`} className="btn" aria-label={`Edit ${label}`} onClick={() => open("experience", undefined, k)}>Edit</button>
                      </span>
                    )}
                  </RoleRow>
                );
              })
            )}
          </section>

          <section className="profile-sec" aria-labelledby="h-education" data-sec="education">
            <SectionHead id="h-education" title="Education and certifications" action={editButton("education", "Edit education")} />
            {savedNote("education")}
            {editing === "education" ? (
              <div className="fade-in grid gap-3">
                {(eduForm ?? []).map((e, n) => {
                  const set = (patch: Partial<EducationFields>) => { setEduForm((all) => all!.map((x) => (x.key === e.key ? { ...x, ...patch } : x))); touch(); };
                  return (
                    <fieldset key={e.key} className="border border-border/60 rounded-lg p-3 m-0 grid gap-3 grid-cols-2">
                      <legend className="label px-1">Entry {n + 1}</legend>
                      {([["institution", "School, college or university", "col-span-2"], ["qualification", "Degree, course or certificate", "col-span-2"]] as const).map(([k2, label2, span]) => (
                        <div key={k2} className={span}>
                          <label htmlFor={`edu-${k2}-${e.key}`} className="label">{label2}</label>
                          <input id={`edu-${k2}-${e.key}`} className="input" value={e[k2]} maxLength={200}
                            aria-invalid={errField === `edu-${k2}-${e.key}` || undefined} aria-describedby={errField === `edu-${k2}-${e.key}` ? "edu-err" : undefined}
                            onChange={(ev) => set({ [k2]: ev.target.value })} />
                        </div>
                      ))}
                      {(["from", "to"] as const).map((k2) => (
                        <div key={k2} className="col-span-2 sm:col-span-1">
                          <MonthYear id={`edu-${k2}-${e.key}`} label={k2 === "from" ? "From" : "To"} value={e[k2]} invalid={errField === `edu-${k2}-${e.key}-year`}
                            describedBy={errField === `edu-${k2}-${e.key}-year` ? "edu-err" : undefined} onChange={(v) => set({ [k2]: v })} />
                        </div>
                      ))}
                      <button type="button" className="btn-link justify-self-start col-span-2" onClick={() => { setEduForm((all) => all!.filter((x) => x.key !== e.key)); touch(); setFocusTarget("#add-edu"); }}>Remove entry {n + 1}</button>
                    </fieldset>
                  );
                })}
                {formErr && <p id="edu-err" className="notice notice-err m-0" role="alert">{formErr}</p>}
                <button type="button" id="add-edu" className="btn-link justify-self-start" onClick={() => { const key = nextKey++; setEduForm((all) => [...(all ?? []), { key, kind: "education", institution: "", qualification: "", from: "", to: "" }]); touch(); setFocusTarget(`#edu-institution-${key}`); }}>Add an entry</button>
                {doneBar("education")}
              </div>
            ) : <EducationView facts={shown("education")} />}
          </section>

          </div>
        </form>
        <div id="replace-cv">{replaceCv}</div>
        <section aria-labelledby="discard-h" className="border-t border-border pt-4 mt-2">
          <h2 id="discard-h" className="sr-only">Discard this draft</h2>
          {!discard ? (
            <button type="button" id="discard-open" className="btn-link text-sm p-0" style={{ color: "var(--bad)" }} onClick={() => { setDiscard(true); setFocusTarget("#discard-confirm"); }}>Discard this draft</button>
          ) : (
            <form action={discardAction} className="notice notice-err m-0 grid gap-2" onSubmit={() => { sendingRef.current = true; }}>
              <p className="m-0">{hasApproved
                ? "Discard this draft? Everything in it is lost. Your approved profile stays in use."
                : "Discard this draft? Everything in it is lost, and you start again by uploading a CV or filling it in by hand."}</p>
              <div className="flex flex-wrap gap-2">
                <button id="discard-confirm" className="btn btn-danger">Discard draft</button>
                <button type="button" className="btn" onClick={() => { setDiscard(false); setFocusTarget("#discard-open"); }}>Keep it</button>
              </div>
            </form>
          )}
        </section>
      </div>

      <aside aria-label="Before you approve" className="hidden min-[960px]:grid gap-3 self-start sticky top-4">
        <h2 className="text-[15px] font-semibold">Before you approve</h2>
        <p className="hint m-0">Only what you approve is used in applications.</p>
        {checkList}
        {dirty && <p className="text-[13px] profile-warn m-0" role="status">Unsaved changes</p>}
        {actions(false)}
        <button type="button" className="btn-link text-sm justify-self-start" onClick={openReplaceCv}>Upload a different CV</button>
      </aside>

      {drawer && (
        <div id="checks-drawer" className="slide-up min-[960px]:hidden fixed inset-x-0 bottom-16 max-h-[70vh] overflow-auto bg-surface border-t border-border shadow-[0_-8px_24px_rgb(0_0_0/0.12)] p-4 z-10">
          <h2 className="text-[15px] font-semibold mb-2.5">Before you approve</h2>
          {checkList}
          <div className="flex flex-wrap gap-2 mt-4">
            <button form={FORM_ID} name="intent" value="save" className="btn" disabled={!!sending}>{sending === "save" ? "Saving…" : "Save draft"}</button>
            <button type="button" className="btn-link" onClick={openReplaceCv}>Upload a different CV</button>
            <button type="button" className="btn-link" onClick={() => { setDrawer(false); setFocusTarget("#checks-toggle"); }}>Close</button>
          </div>
        </div>
      )}
      <div className="checks-bar min-[960px]:hidden fixed inset-x-0 bottom-0 z-20 bg-surface border-t border-border px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] flex items-center gap-3">
        <button type="button" id="checks-toggle" className="btn-link flex-1 text-left min-h-11" aria-expanded={drawer} aria-controls="checks-drawer" onClick={() => setDrawer(!drawer)}>
          {toCheck ? `${toCheck} ${toCheck === 1 ? "thing" : "things"} to check` : "Nothing to check"}{dirty ? ", unsaved" : ""}
        </button>
        {actions(true)}
      </div>
    </div>
  );
}
