"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";

/** One line of the list. `opens` shows a further list (a country's cities) instead of choosing it. */
export type Choice = { name: string; also?: string[]; note?: string; tag?: string; opens?: Choice[] };
export type ChoiceGroup = { name: string; choices: Choice[] };

const OTHER = "~other";
const FOUND_MAX = 30;

function rank(c: Choice, q: string): number {
  const names = [c.name, ...(c.also ?? [])].map((n) => n.toLowerCase());
  if (names.includes(q)) return 0;
  if (names.some((n) => n.startsWith(q))) return 1;
  return q.length > 1 && names.some((n) => n.split(/[\s,&/()-]+/).some((w) => w.startsWith(q))) ? 2 : 9;
}

/**
 * Choose several things from a searchable list. "Other" is always in view and opens a box to type
 * in; what is typed there counts as soon as it is typed, so it is saved even if Add is not pressed.
 * Anything not on the list has a dashed outline. The field keeps its own state: `onChange` reports
 * the full list each time.
 */
export function ListPicker({ id, label, groups, hidden, initial, add, listed, onChange, max, placeholder, otherLabel, hint, chosenLabel, startOpen = false }: {
  id: string; label: string; groups: ChoiceGroup[];
  /** Found by searching, but not shown in the list itself. */
  hidden?: Choice[];
  /** What is stored now. Never shortened, even when it is over `max`. */
  initial: string[];
  /** The list with typed text added, spelled and limited as this field needs. */
  add: (list: string[], typed: string) => string[];
  listed: (value: string) => boolean;
  onChange: (values: string[]) => void;
  max: number; placeholder: string; otherLabel: string; hint: string; chosenLabel: string; startOpen?: boolean;
}) {
  const uid = useId();
  const [values, setValues] = useState(initial);
  const [open, setOpen] = useState(startOpen);
  const [query, setQuery] = useState("");
  const [inside, setInside] = useState<Choice | null>(null);
  const [at, setAt] = useState(-1);
  const [other, setOther] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const otherInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const focusNext = useRef<"other" | "search" | number | null>(null);

  const q = query.trim().toLowerCase();
  const shown: ChoiceGroup[] = useMemo(() => {
    if (q) {
      const seen = new Set<string>();
      const all = [...groups.flatMap((g) => g.choices), ...(hidden ?? [])];
      const found = all.map((c) => ({ c, r: rank(c, q) })).filter((x) => x.r < 9 && !seen.has(x.c.name) && seen.add(x.c.name)).sort((a, b) => a.r - b.r);
      return [{ name: "", choices: found.slice(0, FOUND_MAX).map((x) => x.c) }];
    }
    return inside ? [{ name: "", choices: inside.opens! }] : groups;
  }, [q, inside, groups, hidden]);
  const flat = shown.flatMap((g) => g.choices);
  const nothing = q !== "" && flat.length === 0;
  const items: (Choice | typeof OTHER)[] = [...flat, OTHER];
  const current = open && at >= 0 && at < items.length ? at : -1;

  // The button or box just used may be gone, so focus moves to what takes its place.
  useEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    if (next === "other") return otherInput.current?.focus();
    const chips = root.current?.querySelectorAll<HTMLElement>("[data-chosen] button");
    const chip = typeof next === "number" && chips?.length ? chips[Math.min(next, chips.length - 1)] : null;
    (chip ?? input.current)?.focus({ preventScroll: true });
  });

  // Opened by choosing Edit: a phone shows the list without its keyboard on top of it.
  useEffect(() => {
    if (startOpen) (matchMedia("(pointer: coarse)").matches ? root.current : input.current)?.focus({ preventScroll: true });
  }, [startOpen]);

  // On click, not on press: closing moves what is below, and a press that has begun must still land.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!e.composedPath().includes(root.current!)) setOpen(false); };
    document.addEventListener("click", away);
    return () => document.removeEventListener("click", away);
  }, [open]);

  // Keep the highlighted line in view, clear of the pinned Other.
  useEffect(() => {
    const box = list.current;
    const row = current >= 0 ? box?.querySelector<HTMLElement>(`[data-i="${current}"]`) : null;
    if (!box || !row || row.closest(".pick-other")) return;
    const [b, r] = [box.getBoundingClientRect(), row.getBoundingClientRect()];
    const bottom = b.bottom - (box.querySelector<HTMLElement>(".pick-other")?.offsetHeight ?? 0);
    if (r.top < b.top) box.scrollTop -= b.top - r.top + 32;
    else if (r.bottom > bottom) box.scrollTop += r.bottom - bottom + 6;
  }, [current, inside, q]);

  const report = (next: string[], typed: string | null) => onChange(typed?.trim() ? add(next, typed) : next);
  const change = (next: string[], say: string) => { setValues(next); setSaid(say); report(next, other); };
  const full = values.length >= max;
  const has = (name: string) => values.some((v) => v.toLowerCase() === name.toLowerCase());
  const search = (text: string) => { setQuery(text); setOpen(true); setAt(text.trim() ? 0 : -1); if (list.current) list.current.scrollTop = 0; };
  const goBack = () => {
    const i = groups.flatMap((g) => g.choices).findIndex((c) => c.name === inside?.name);
    setInside(null); setAt(i); focusNext.current = "search";
  };

  const pick = (i: number) => {
    const c = items[i];
    if (c === undefined) return;
    if (c === OTHER) {
      const typed = query.trim();
      setOther(typed); setOpen(false); setQuery(""); setAt(-1);
      report(values, typed);
      focusNext.current = "other";
      return;
    }
    if (c.opens) {
      setInside(c); setQuery(""); setAt(0); setSaid(`${c.name}, ${c.opens.length} choices.`);
      if (list.current) list.current.scrollTop = 0;
      return;
    }
    if (has(c.name)) change(values.filter((v) => v.toLowerCase() !== c.name.toLowerCase()), `Removed ${c.name}.`);
    else if (full) return setSaid(`That is the most you can have (${max}).`);
    else change([...values, c.name], `Added ${c.name}.`);
    setAt(i);
    if (q) { setQuery(""); setAt(-1); }
  };

  const addOther = () => {
    const next = add(values, other ?? "");
    setValues(next); setOther(null); setSaid(next.length > values.length ? `Added ${next.slice(values.length).join(", ")}.` : "");
    onChange(next);
    focusNext.current = "search";
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) { setOpen(true); setAt(0); return; }
      const step = e.key === "ArrowDown" ? 1 : -1;
      setAt(current < 0 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault(); // never sends the form from here
      if (open && current >= 0) pick(current);
      else setOpen(true);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      if (query) search("");
      else if (inside) goBack();
      else setOpen(false);
    } else if (e.key === "Backspace" && !query && inside) goBack();
    else if (e.key === "Tab") setOpen(false);
  };

  let n = 0;
  return (
    <div ref={root} role="group" aria-label={`Choose ${label.toLowerCase()}`} tabIndex={-1} className="pick">
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-2 m-0 mb-2 p-0 list-none" data-chosen aria-label={chosenLabel}>
          {values.map((v, i) => (
            <li key={v} className={`skill-tag ${listed(v) ? "" : "own"}`}>
              <span className="break-words min-w-0">{v}</span>
              <button type="button" aria-label={`Remove ${v}`} onClick={() => { focusNext.current = i; change(values.filter((x) => x !== v), `Removed ${v}.`); }}>
                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="pick-box">
        <input ref={input} id={id} className="input" role="combobox" aria-expanded={open} aria-controls={`${uid}-list`} aria-autocomplete="list" aria-describedby={`${uid}-hint`}
          aria-activedescendant={current >= 0 ? `${uid}-${current}` : undefined} autoComplete="off" maxLength={80} placeholder={placeholder}
          value={query} onChange={(e) => search(e.target.value)} onClick={() => setOpen(true)} onKeyDown={onKey} />
        <button type="button" tabIndex={-1} aria-label={open ? "Close the list" : "Show the list"} onClick={() => { setOpen(!open); input.current?.focus(); }}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        </button>
      </div>
      {open && (
        <div className="pick-pop">
          {inside && !q && (
            <div className="pick-head">
              <button type="button" onClick={goBack}>
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>Back
              </button>
              <span>{inside.name}</span>
            </div>
          )}
          <div ref={list} id={`${uid}-list`} role="listbox" aria-multiselectable="true" aria-label={`${label} list`} className="pick-list"
            onMouseDown={(e) => e.preventDefault()}>
            {nothing && <p className="hint m-0 p-3">Nothing in the list for “{query.trim()}”.</p>}
            {shown.map((g) => (
              <div key={g.name} role={g.name ? "group" : "presentation"} aria-label={g.name || undefined} className="pick-group">
                {g.name && <p aria-hidden="true">{g.name}</p>}
                {g.choices.map((c) => {
                  const i = n++;
                  const on = !c.opens && has(c.name);
                  return (
                    <div key={c.name} id={`${uid}-${i}`} data-i={i} role="option" aria-selected={on} className={`pick-opt ${i === current ? "on" : ""}`}
                      onClick={() => pick(i)} onMouseMove={() => { if (i !== at) setAt(i); }}>
                      <span className={c.opens ? "" : "pick-check"} aria-hidden="true">
                        {on && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
                      </span>
                      <span className="min-w-0">{c.name}{c.note && <small>{c.note}</small>}</span>
                      <span className="pick-tag">{c.tag}
                        {c.opens && <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
            <div role="group" aria-label="Not in the list" className="pick-other">
              <div id={`${uid}-${n}`} data-i={n} role="option" aria-selected={false} className={`pick-opt ${current === flat.length ? "on" : ""}`}
                onClick={() => pick(flat.length)} onMouseMove={() => { if (at !== flat.length) setAt(flat.length); }}>
                <span /><span className="min-w-0">{nothing ? `Other: use “${query.trim()}”` : "Other"}</span>
              </div>
            </div>
          </div>
        </div>
      )}
      {other !== null && (
        <div className="mt-2">
          <label htmlFor={`${id}-other`} className="label">{otherLabel}</label>
          <div className="flex gap-2">
            <input ref={otherInput} id={`${id}-other`} className="input min-w-0 flex-1" value={other} maxLength={200} autoComplete="off" enterKeyHint="done"
              onChange={(e) => { setOther(e.target.value); report(values, e.target.value); }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); addOther(); } }} />
            <button type="button" className="btn" disabled={!other.trim() || full} onClick={addOther}>Add</button>
          </div>
        </div>
      )}
      <p id={`${uid}-hint`} className="hint m-0 mt-1.5">{full ? `That is the most you can have (${max}). Remove one to add another.` : hint}</p>
      <p role="status" className="sr-only">{said}</p>
    </div>
  );
}
