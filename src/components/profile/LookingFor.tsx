"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { updatePreferenceAction } from "@/app/profile/actions";
import type { Preferences } from "@/lib/profile";
import { PREF_FIELDS, PrefInput, type PrefField, type PrefKey } from "./PrefInputs";
import { SectionHead, WORK_LABEL } from "./ProfileView";

/** What the candidate is looking for, on an approved profile: choose a field, change it, save. */
export function LookingFor({ prefs, findJobs }: { prefs: Preferences; findJobs: boolean }) {
  const [open, setOpen] = useState<PrefKey | null>(null);
  const [saved, setSaved] = useState<PrefField | null>(null);
  return (
    <section id="looking-for" className="profile-sheet pref-sheet min-w-0 scroll-mt-4" aria-labelledby="h-prefs">
      <SectionHead id="h-prefs" title="What you are looking for" />
      <p className="hint m-0 mb-2">Choose a line to change it. Changes are used straight away.</p>
      <div className="pref-list">
        {PREF_FIELDS.map((f) => (
          <PrefRow key={f.key} field={f} value={prefs[f.key]} locations={prefs.locations} open={open === f.key}
            onOpen={() => { setSaved(null); setOpen(f.key); }} onClose={(done) => { setOpen(null); if (done) setSaved(f); }} />
        ))}
      </div>
      <p role="status" className="m-0 mt-2 text-sm text-ok">
        {saved && <>{saved.label} saved.{findJobs && saved.key !== "notice_period" && <> <Link href="/sources" className="link">See matching jobs</Link></>}</>}
      </p>
    </section>
  );
}

function PrefRow({ field, value, locations, open, onOpen, onClose }: { field: PrefField; value: string; locations: string; open: boolean; onOpen: () => void; onClose: (saved: boolean) => void }) {
  const shown = field.key === "work_arrangement" ? WORK_LABEL[value as Preferences["work_arrangement"]] : value;
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // Closing the form returns focus to the line it came from.
  useEffect(() => {
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);
  if (open) return <PrefForm field={field} value={value} locations={locations} onClose={onClose} />;
  return (
    <button ref={button} type="button" className="pref-row" onClick={onOpen}>
      <span className="text-[13px] text-muted">{field.label}</span>
      <span className="break-words min-w-0">{shown || <span className="text-muted">Not set</span>}</span>
      <span className="pref-edit">{shown ? "Edit" : "Add"}</span>
    </button>
  );
}

function PrefForm({ field, value, locations, onClose }: { field: PrefField; value: string; locations: string; onClose: (saved: boolean) => void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  const [saving, start] = useTransition();
  const id = `looking-${field.key}`;
  const form = useRef<HTMLFormElement>(null);
  // Lists move focus themselves (ListPicker).
  useEffect(() => form.current?.querySelector<HTMLElement>("select")?.focus(), []);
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
      {field.key === "salary_preference" ? <p className="label m-0">{field.label}, a year</p> : <label htmlFor={id} className="label m-0">{field.label}</label>}
      <PrefInput field={field} id={id} value={draft} locations={locations} onChange={(v) => { setDraft(v); setError(""); }} startOpen />
      {error && <p role="alert" className="m-0 text-sm text-bad">{error}</p>}
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" className="btn" disabled={saving} onClick={() => onClose(false)}>Cancel</button>
      </div>
    </form>
  );
}
