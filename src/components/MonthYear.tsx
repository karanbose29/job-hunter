"use client";
import { useState } from "react";
import { tidyDate } from "@/lib/profile-display";

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const YEARS = Array.from({ length: new Date().getFullYear() - 1959 }, (_, i) => String(new Date().getFullYear() - i));

/** A month (optional) and a year, as two lists, so every date is written the same way. */
export function MonthYear({ id, label, value, onChange, disabled, invalid, describedBy, required, hint }: {
  id: string; label: string; value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean; describedBy?: string;
  /** The year must be chosen before the form is sent. */ required?: boolean;
  /** A line under the lists. */ hint?: string;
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
        <select id={`${id}-year`} className="select" aria-label={`${label} year`} value={year} required={required} aria-invalid={invalid || undefined}
          aria-describedby={[describedBy, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined}
          onChange={(e) => send(month, e.target.value)}>
          <option value="">Year</option>
          {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      {hint && <p id={`${id}-hint`} className="hint mt-1 mb-0">{hint}</p>}
    </fieldset>
  );
}
