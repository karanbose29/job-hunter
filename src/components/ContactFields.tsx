import { STRENGTH_LABEL, STRENGTHS } from "@/lib/referrals";
import type { Contact } from "@/lib/services/crm";

/** The fields of a contact form. `idPrefix` keeps ids unique when two forms share a page. */
export function ContactFields({ c, idPrefix, compact = false }: { c?: Partial<Contact>; idPrefix: string; compact?: boolean }) {
  const f = (name: keyof Contact, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`${idPrefix}-${name}`} className="label">{label}</label>
      <input id={`${idPrefix}-${name}`} name={name} defaultValue={(c?.[name] as string) ?? ""} className="input w-full" {...props} />
    </div>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {f("name", "Name", { required: true, maxLength: 200, autoComplete: "off" })}
      {f("company", "Company", { maxLength: 200 })}
      {f("title", "Job title", { maxLength: 200, placeholder: "e.g. Talent partner" })}
      {f("email", "Email", { type: "email", maxLength: 320, autoComplete: "off" })}
      {!compact && f("phone", "Phone", { type: "tel", maxLength: 50, autoComplete: "off" })}
      {!compact && f("profile_url", "Profile link", { type: "url", maxLength: 500, placeholder: "https://" })}
      {!compact && <div className="sm:col-span-2">{f("how_we_know", "How you know them", { maxLength: 500, placeholder: "e.g. Worked together at Lumen" })}</div>}
      {!compact && (
        <div className="sm:col-span-2">
          <label htmlFor={`${idPrefix}-strength`} className="label">How well you know them</label>
          <select id={`${idPrefix}-strength`} name="relationship_strength" defaultValue={c?.relationship_strength ?? 2} className="select">
            {STRENGTHS.map((s) => <option key={s} value={s}>{STRENGTH_LABEL[s]}</option>)}
          </select>
        </div>
      )}
      {!compact && (
        <div className="sm:col-span-2">
          <label htmlFor={`${idPrefix}-notes`} className="label">Notes</label>
          <textarea id={`${idPrefix}-notes`} name="notes" defaultValue={c?.notes ?? ""} maxLength={5000} rows={4} className="textarea w-full" />
        </div>
      )}
    </div>
  );
}
