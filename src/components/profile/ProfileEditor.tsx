"use client";

import { useEffect, useRef, useState } from "react";
import type { Fact, Preferences, ProfileData } from "@/lib/profile";
import { cvTextOf } from "@/lib/skills";
import { describeRole, groupExperience, sectionOf } from "@/lib/profile-display";
import { PREF_FIELDS, PrefInput } from "./PrefInputs";
import { SkillPicker } from "./Skills";
import { EducationView, RolesView, SectionHead, SkillsView } from "./ProfileView";

/**
 * The draft profile, read like a CV with each section edited in place. Everything lives in one
 * form that posts the same fields `saveDraftAction` has always read, so saving and approving work
 * exactly as before. Visible controls carry no `name`: the hidden inputs below are what is sent.
 */

type Line = { key: number; kind: Fact["kind"]; text: string; role?: boolean };
type Sec = "about" | "summary" | "experience" | "education" | "skills" | "prefs";
type Check = { level: "block" | "warn" | "info"; text: string; sec: Sec; field?: string };

const FORM_ID = "profile-form";

// Consecutive heading lines form one role; lines before the first heading have no role.
function editGroups(ls: Line[]) {
  const out: { head: Line[]; lines: Line[] }[] = [];
  let prevRole = false;
  for (const l of ls) {
    if (l.role) {
      if (prevRole) out[out.length - 1].head.push(l);
      else out.push({ head: [l], lines: [] });
    } else {
      if (!out.length) out.push({ head: [], lines: [] });
      out[out.length - 1].lines.push(l);
    }
    prevRole = !!l.role;
  }
  return out;
}
let nextKey = 0;

function Icon({ level }: { level: Check["level"] }) {
  const color = level === "block" ? "var(--bad)" : level === "warn" ? "var(--warn-ink)" : "var(--muted)";
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" className="mt-0.5 shrink-0">
      <circle cx="12" cy="12" r="9" />
      {level === "block" ? <path d="M15 9l-6 6M9 9l6 6" /> : level === "warn" ? <path d="M12 8v5M12 16h.01" /> : <path d="M12 11v5M12 8h.01" />}
    </svg>
  );
}

export function ProfileEditor({ data, prefs: initialPrefs, warnings, version, fromCv, hasApproved, action, replaceCv }: {
  data: ProfileData;
  prefs: Preferences;
  warnings: string[];
  version: number;
  fromCv: boolean;
  hasApproved: boolean;
  action: (formData: FormData) => Promise<void>;
  replaceCv: React.ReactNode;
}) {
  const [about, setAbout] = useState({
    full_name: data.full_name, headline: data.headline, location: data.location, email: data.email, phone: data.phone,
    years: data.years_experience === null ? "" : String(data.years_experience),
  });
  const [skills, setSkills] = useState(data.skills);
  const [lines, setLines] = useState<Line[]>(() => {
    // Mark the lines that make up each role heading; while editing, they stay headings even if their text changes.
    const heads = new Set(groupExperience(data.facts).flatMap((g) => g.head));
    return data.facts.map((f) => ({ key: nextKey++, kind: f.kind, text: f.text, role: heads.has(f) }));
  });
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [prefs, setPrefs] = useState(initialPrefs);
  const [editing, setEditing] = useState<Sec | null>(null);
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
    const el = document.querySelector<HTMLElement>(focusRef.current);
    focusRef.current = null;
    if (el) { el.focus(); el.scrollIntoView({ block: "center" }); }
  });

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setDrawer(false); setFocusTarget("#checks-toggle"); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [drawer]);

  const touch = () => setDirty(true);
  const open = (sec: Sec, field?: string) => {
    setEditing(sec);
    setDrawer(false);
    setFocusTarget(field ? `#pf-${field}` : `[data-sec="${sec}"] input:not([type=hidden]), [data-sec="${sec}"] textarea, [data-sec="${sec}"] select`);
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
  const done = (sec: Sec) => {
    setLines((ls) => ls.filter((l) => !removed.has(l.key) && l.text.trim()));
    setRemoved(new Set());
    setEditing(null);
    setFocusTarget(`#edit-${sec}`);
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
  const lastOf = (sec: ReturnType<typeof sectionOf>) => {
    const found = lines.filter((l) => sectionOf(l.kind) === sec).at(-1);
    return found ? found.key : null;
  };

  const editButton = (sec: Sec, label: string) =>
    editing === sec ? null : <button type="button" id={`edit-${sec}`} className="btn" aria-label={label} onClick={() => open(sec)}>Edit</button>;
  const doneBar = (sec: Sec) => (
    <div className="mt-4">
      <button type="button" className="btn btn-primary" onClick={() => done(sec)}>Done</button>
      <p className="hint mt-1">Changes stay on this page until you save the draft.</p>
    </div>
  );

  const lineRow = (line: Line, label: string) => {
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
        <button type="button" className="btn" aria-label={`Remove: ${line.text.slice(0, 40) || "empty line"}`} onClick={() => remove(line.key)}>Remove</button>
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
        <form id={FORM_ID} action={action} onSubmit={onSubmit} className="grid gap-4"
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
              {editing === "summary" ? (
                <div className="fade-in grid gap-2">
                  {linesOf("summary").map((l) => lineRow(l, "Summary line"))}
                  {doneBar("summary")}
                </div>
              ) : shown("summary").map((l) => <p key={l.key} className="m-0">{l.text}</p>)}
            </section>
          )}

          <section className="profile-sec" aria-labelledby="h-experience" data-sec="experience">
            <SectionHead id="h-experience" title="Experience" action={editButton("experience", "Edit experience")} />
            {editing === "experience" ? (
              <div className="fade-in">
                <p className="hint mb-2">Each role starts with its title, employer, city and dates. Keep the dates in it so the role is still recognised after you save. The lines under it are what you did there.</p>
                {editGroups(linesOf("experience")).map((g, i) => (
                  <div key={g.head[0]?.key ?? `none-${i}`} className="border border-border/60 rounded-lg p-3 mt-3">
                    {g.head.length > 0 ? (
                      <>
                        <p className="label m-0 mb-1">Role {i + 1}</p>
                        <div className="grid gap-2">{g.head.map((h) => lineRow(h, `Role ${i + 1}: title, employer, city and dates`))}</div>
                      </>
                    ) : <p className="label m-0">Lines not under a role</p>}
                    <p className="label mt-3 mb-1">What you did</p>
                    <div className="grid gap-2">{g.lines.map((l) => lineRow(l, "What you did"))}</div>
                    <button type="button" className="btn-link mt-2" onClick={() => insertAfter((g.lines.at(-1) ?? g.head.at(-1))!.key, { key: nextKey++, kind: "experience", text: "" })}>Add a line</button>
                  </div>
                ))}
                <button type="button" className="btn mt-3" onClick={() => insertAfter(lastOf("experience"), { key: nextKey++, kind: "experience", text: "", role: true }, { key: nextKey++, kind: "experience", text: "" })}>Add role</button>
                {doneBar("experience")}
              </div>
            ) : <RolesView groups={groups.map((g) => ({ role: g.head.length ? describeRole(g.head.map((h) => h.text)) : null, lines: g.lines.map((l) => l.text) }))} />}
          </section>

          <section className="profile-sec" aria-labelledby="h-education" data-sec="education">
            <SectionHead id="h-education" title="Education and certifications" action={editButton("education", "Edit education")} />
            {editing === "education" ? (
              <div className="fade-in grid gap-2">
                {linesOf("education").map((l) => lineRow(l, "Education or certification"))}
                <button type="button" className="btn-link justify-self-start" onClick={() => insertAfter(lastOf("education"), { key: nextKey++, kind: "education", text: "" })}>Add a line</button>
                {doneBar("education")}
              </div>
            ) : <EducationView facts={shown("education")} />}
          </section>

          </div>
        </form>
        <div id="replace-cv">{replaceCv}</div>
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
