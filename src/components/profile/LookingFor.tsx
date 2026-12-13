"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { updatePreferenceAction } from "@/app/profile/actions";
import type { Preferences } from "@/lib/profile";
import { SectionHead, WORK_LABEL } from "./ProfileView";

type Key = keyof Preferences;
type Field = { key: Key; label: string; placeholder: string; hint?: string; max: number };
export const PREF_FIELDS: Field[] = [
  { key: "desired_roles", label: "Roles", placeholder: "General Manager, Operations Director", hint: "Use job titles companies advertise, separated by commas. We look for these words in each job's title.", max: 300 },
  { key: "locations", label: "Locations", placeholder: "Bengaluru, Remote (India)", max: 300 },
  { key: "work_arrangement", label: "Work arrangement", placeholder: "", max: 10 },
  { key: "salary_preference", label: "Expected salary", placeholder: "₹30–35 LPA", max: 200 },
  { key: "notice_period", label: "Notice period", placeholder: "60 days", max: 100 },
];
const WORK = Object.keys(WORK_LABEL) as Preferences["work_arrangement"][];

/** One preference's input, the same in the approved profile and in a draft. */
export function PrefInput({ field, id, value, onChange, describedBy }: { field: Field; id: string; value: string; onChange: (v: string) => void; describedBy?: string }) {
  if (field.key === "work_arrangement") {
    return (
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {WORK.map((v) => <option key={v} value={v}>{WORK_LABEL[v] || "Not specified"}</option>)}
      </select>
    );
  }
  return <input id={id} className="input" value={value} placeholder={field.placeholder} maxLength={field.max} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} />;
}

/** What the candidate is looking for, on an approved profile: choose a field, change it, save. */
export function LookingFor({ prefs, findJobs }: { prefs: Preferences; findJobs: boolean }) {
  const [open, setOpen] = useState<Key | null>(null);
  const [saved, setSaved] = useState<Field | null>(null);
  return (
    <section id="looking-for" className="profile-sheet pref-sheet min-w-0 scroll-mt-4" aria-labelledby="h-prefs">
      <SectionHead id="h-prefs" title="What you are looking for" />
      <p className="hint m-0 mb-2">Choose a line to change it. Changes are used straight away.</p>
      <div className="pref-list">
        {PREF_FIELDS.map((f) => (
          <PrefRow key={f.key} field={f} value={prefs[f.key]} open={open === f.key}
            onOpen={() => { setSaved(null); setOpen(f.key); }} onClose={(done) => { setOpen(null); if (done) setSaved(f); }} />
        ))}
      </div>
      <p role="status" className="m-0 mt-2 text-sm text-ok">
        {saved && <>{saved.label} saved.{findJobs && saved.key !== "notice_period" && <> <Link href="/sources" className="link">See matching jobs</Link></>}</>}
      </p>
    </section>
  );
}

function PrefRow({ field, value, open, onOpen, onClose }: { field: Field; value: string; open: boolean; onOpen: () => void; onClose: (saved: boolean) => void }) {
  const shown = field.key === "work_arrangement" ? WORK_LABEL[value as Preferences["work_arrangement"]] : value;
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // Closing the form returns focus to the line it came from.
  useEffect(() => {
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);
  if (open) return <PrefForm field={field} value={value} onClose={onClose} />;
  return (
    <button ref={button} type="button" className="pref-row" onClick={onOpen}>
      <span className="text-[13px] text-muted">{field.label}</span>
      <span className="break-words min-w-0">{shown || <span className="text-muted">Not set</span>}</span>
      <span className="pref-edit">{shown ? "Edit" : "Add"}</span>
    </button>
  );
}

function PrefForm({ field, value, onClose }: { field: Field; value: string; onClose: (saved: boolean) => void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  const [saving, start] = useTransition();
  const id = `looking-${field.key}`;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector<HTMLElement>("input, select")?.focus(), []);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (draft.trim() === value) return onClose(false);
    start(async () => {
      const res = await updatePreferenceAction(field.key, draft).catch(() => ({ error: "Could not save. Check your connection and try again." }));
      if (res.error) setError(res.error);
      else onClose(true);
    });
  };
  return (
    <form ref={form} onSubmit={submit} onKeyDown={(e) => { if (e.key === "Escape" && !saving) onClose(false); }} className="fade-in py-3 grid gap-2">
      <label htmlFor={id} className="label m-0">{field.label}</label>
      <PrefInput field={field} id={id} value={draft} onChange={setDraft} describedBy={field.hint ? `${id}-hint` : undefined} />
      {field.hint && <p id={`${id}-hint`} className="hint m-0">{field.hint}</p>}
      {error && <p role="alert" className="m-0 text-sm text-bad">{error}</p>}
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" className="btn" disabled={saving} onClick={() => onClose(false)}>Cancel</button>
      </div>
    </form>
  );
}
