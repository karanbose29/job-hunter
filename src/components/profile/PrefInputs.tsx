"use client";
import { useState } from "react";
import { parsePay } from "@/lib/fit/match";
import type { Preferences } from "@/lib/profile";
import { anywhereIn, COUNTRIES, INDIA, NOTICE_CHOICES, POPULAR_ABROAD, REMOTE_CHOICES, ROLE_GROUPS, SINGAPORE, type CityChoice } from "@/lib/preference-lists";
import { addChoices, listedNotice, listedPlace, listedRoleWith, MAX_CHOICES, tidyRole, PAY_CHOICES, payLabel, payText, readPay, wantsAbroad, type PayChoice } from "@/lib/preference-values";
import { ListPicker, type Choice, type ChoiceGroup } from "./ListPicker";
import { useMoreRoles } from "./MoreRoles";
import { WORK_LABEL } from "./ProfileView";

export type PrefKey = keyof Preferences;
export type PrefField = { key: PrefKey; label: string };
export const PREF_FIELDS: PrefField[] = [
  { key: "desired_roles", label: "Roles" },
  { key: "locations", label: "Locations" },
  { key: "work_arrangement", label: "Work arrangement" },
  { key: "salary_preference", label: "Expected salary" },
  { key: "notice_period", label: "Notice period" },
];

const ROLES: ChoiceGroup[] = ROLE_GROUPS.map((g) => ({
  name: g.name,
  choices: g.roles.map((r) => ({ name: r.name, also: [...r.finds, ...r.search], note: r.finds.length ? `Also finds ${r.finds.slice(0, 2).join(", ")}` : undefined })),
}));

const cityChoice = (c: CityChoice, tag?: string): Choice => ({ name: c.name, also: [...c.also, ...c.places.flatMap((p) => p.names)], tag, note: c.name === "Delhi NCR" ? "Includes Gurugram and Noida" : undefined });
const ABROAD = COUNTRIES.flatMap((c) => c.cities.map((x) => cityChoice(x, c.name)));
const PLACES: ChoiceGroup[] = [
  { name: "Remote", choices: REMOTE_CHOICES },
  { name: "India", choices: [...INDIA.cities.map((c) => cityChoice(c)), { name: anywhereIn(INDIA) }] },
  { name: "Popular abroad", choices: POPULAR_ABROAD.map((n) => ABROAD.find((c) => c.name === n) ?? cityChoice(SINGAPORE)) },
  { name: "All cities by country", choices: COUNTRIES.map((c) => ({
    name: c.name, also: c.also, tag: `${c.cities.length} ${c.cities.length === 1 ? "city" : "cities"}`,
    opens: [{ name: anywhereIn(c) }, ...c.cities.map((x) => cityChoice(x))],
  })) },
];
const PLACES_FOUND = [...ABROAD, ...COUNTRIES.map((c) => ({ name: anywhereIn(c), also: [c.name, ...c.also] }))];

const WORK = Object.keys(WORK_LABEL) as Preferences["work_arrangement"][];
const OTHER = "other";

/** One preference, the same in the approved profile and in a draft. `startOpen`: the list is open and focused at once. */
export function PrefInput({ field, id, value, locations, onChange, startOpen = false }: {
  field: PrefField; id: string; value: string;
  /** Where the candidate wants to work, for the note about pay abroad. */
  locations: string;
  onChange: (v: string) => void; startOpen?: boolean;
}) {
  const moreRoles = useMoreRoles();
  switch (field.key) {
    case "desired_roles": {
      const listed = listedRoleWith(moreRoles);
      const name = (s: string) => listed(s) ?? tidyRole(s);
      const groups = moreRoles.length ? [...ROLES, { name: "More roles", choices: moreRoles.map((n) => ({ name: n })) }] : ROLES;
      return <ListPicker id={id} label={field.label} groups={groups} initial={addChoices([], value, name, Infinity)} max={MAX_CHOICES} startOpen={startOpen}
        add={(list, t) => addChoices(list, t, name)} listed={(v) => listed(v) === v} onChange={(v) => onChange(v.join(", "))}
        placeholder="Search or choose a role" otherLabel="Type a job title" chosenLabel="Your roles" hint={`Choose up to ${MAX_CHOICES}. We also look for other names of the same role.`} />;
    }
    case "locations":
      return <ListPicker id={id} label={field.label} groups={PLACES} hidden={PLACES_FOUND} initial={addChoices([], value, listedPlace, Infinity)} max={MAX_CHOICES} startOpen={startOpen}
        add={(list, t) => addChoices(list, t, listedPlace)} listed={(v) => listedPlace(v) === v} onChange={(v) => onChange(v.join(", "))}
        placeholder="Search cities and countries" otherLabel="Type a city" chosenLabel="Your locations" hint={`Choose up to ${MAX_CHOICES}. Choose a country to see its main cities.`} />;
    case "work_arrangement":
      return (
        <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
          {WORK.map((v) => <option key={v} value={v}>{WORK_LABEL[v] || "Not set"}</option>)}
        </select>
      );
    case "salary_preference":
      return <PayInput id={id} value={value} abroad={wantsAbroad(locations)} onChange={onChange} />;
    case "notice_period":
      return <NoticeInput id={id} value={value} onChange={onChange} />;
  }
}

function NoticeInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const [other, setOther] = useState(value.trim() !== "" && !listedNotice(value));
  return (
    <div className="grid gap-2">
      <select id={id} className="select" value={other ? OTHER : listedNotice(value) ?? ""}
        onChange={(e) => { const o = e.target.value === OTHER; setOther(o); onChange(o ? "" : e.target.value); }}>
        <option value="">Not set</option>
        {NOTICE_CHOICES.map((n) => <option key={n}>{n}</option>)}
        <option value={OTHER}>Other</option>
      </select>
      {other && (
        <div>
          <label htmlFor={`${id}-other`} className="label">Type your notice period</label>
          <input id={`${id}-other`} className="input" value={value} maxLength={100} placeholder="For example, 45 days" onChange={(e) => onChange(e.target.value)} />
        </div>
      )}
    </div>
  );
}

function PayInput({ id, value, abroad, onChange }: { id: string; value: string; abroad: boolean; onChange: (v: string) => void }) {
  const [pay, setPay] = useState<PayChoice>(() => readPay(value));
  const set = (next: PayChoice) => { setPay(next); onChange(payText(next)); };
  const { amounts, label } = PAY_CHOICES[pay.currency];
  const typed = pay.other?.trim() ?? "";
  return (
    <div className="grid gap-2">
      <div className="pay-row">
        <div>
          <label htmlFor={`${id}-currency`} className="label">Currency</label>
          <select id={`${id}-currency`} className="select" value={pay.currency} onChange={(e) => set({ currency: e.target.value, from: 0, to: 0, other: pay.other === null ? null : "" })}>
            {Object.entries(PAY_CHOICES).map(([c, x]) => <option key={c} value={c}>{x.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={id} className="label">From</label>
          <select id={id} className="select" value={pay.other !== null ? OTHER : pay.from || ""}
            onChange={(e) => { const v = e.target.value; const from = Number(v) || 0; set(v === OTHER ? { ...pay, from: 0, to: 0, other: "" } : { ...pay, from, to: from && pay.to > from ? pay.to : 0, other: null }); }}>
            <option value="">Not set</option>
            {amounts.map((n) => <option key={n} value={n}>{payLabel(pay.currency, n)}</option>)}
            <option value={OTHER}>Other</option>
          </select>
        </div>
        {pay.other === null && (
          <div>
            <label htmlFor={`${id}-to`} className="label">To</label>
            <select id={`${id}-to`} className="select" value={pay.to || ""} disabled={!pay.from} onChange={(e) => set({ ...pay, to: Number(e.target.value) || 0 })}>
              <option value="">{pay.from ? "Or more" : "Not set"}</option>
              {amounts.filter((n) => n > pay.from).map((n) => <option key={n} value={n}>{payLabel(pay.currency, n)}</option>)}
            </select>
          </div>
        )}
      </div>
      {pay.other !== null && (
        <div>
          <label htmlFor={`${id}-other`} className="label">Type an amount a year</label>
          <input id={`${id}-other`} className="input" value={pay.other} maxLength={100} placeholder={pay.currency === "INR" ? "For example, 32 LPA" : `For example, ${pay.currency} 135K`}
            aria-describedby={`${id}-other-hint`} onChange={(e) => set({ ...pay, other: e.target.value })} />
          <p id={`${id}-other-hint`} className="hint m-0 mt-1">{typed && !parsePay(payText(pay)) ? `We can't compare this with a job's pay. Write an amount, such as ${pay.currency === "INR" ? "32 LPA" : "135K"}.` : `In ${label.replace(" (LPA)", "").replace(/^Indian rupee$/, "Indian rupees")}, unless you write another currency.`}</p>
        </div>
      )}
      {abroad && pay.currency === "INR" && <p className="hint m-0">You chose places abroad. Pay in other currencies is not converted, so those jobs show pay as something to check.</p>}
    </div>
  );
}
