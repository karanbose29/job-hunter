import Link from "next/link";
import { tagContactsAction } from "@/app/contacts/actions";
import { PathTag } from "@/components/contacts/PathTag";
import { SelectAll } from "@/components/contacts/SelectAll";
import { SubmitButton } from "@/components/SubmitButton";
import { companyKey, employerKey, SOURCE_LABEL, STRENGTH_LABEL, STRENGTHS, type TargetCompany } from "@/lib/referrals";
import type { Contact } from "@/lib/services/crm";

/** Contacts as rows, with company and closeness set for several at once. */
export function ContactsTable({ rows, targets, back }: { rows: Contact[]; targets: TargetCompany[]; back: string }) {
  const byKey = new Map(targets.map((t) => [t.key, t]));
  return (
    <form action={tagContactsAction} className="space-y-3">
      <input type="hidden" name="back" value={back} />
      <fieldset className="card flex flex-wrap items-end gap-3">
        <legend className="sr-only">Change the people you tick</legend>
        <SelectAll count={rows.length} />
        <div className="flex-1 min-w-48">
          <label htmlFor="tag-company" className="label">Company</label>
          <input id="tag-company" name="company" list="target-names" maxLength={200} autoComplete="off" className="input" placeholder="Leave empty to keep" />
          <datalist id="target-names">{targets.map((t) => <option key={t.key} value={t.name} />)}</datalist>
        </div>
        <div className="flex-1 min-w-48">
          <label htmlFor="tag-strength" className="label">How well you know them</label>
          <select id="tag-strength" name="strength" defaultValue="" className="select">
            <option value="">Keep as it is</option>
            {STRENGTHS.map((s) => <option key={s} value={s}>{STRENGTH_LABEL[s]}</option>)}
          </select>
        </div>
        <SubmitButton className="btn">Set for ticked</SubmitButton>
      </fieldset>
      <table className="track-table contacts-table">
        <thead><tr><th scope="col"><span className="sr-only">Tick</span></th><th scope="col">Name</th><th scope="col">Company</th><th scope="col">Closeness</th><th scope="col">Roles there</th><th scope="col">From</th></tr></thead>
        <tbody>
          {rows.map((c) => {
            const at = byKey.get(employerKey(companyKey(c.company)));
            return (
              <tr key={c.id}>
                <td className="contacts-tick"><label><input type="checkbox" name="id" value={c.id} /><span className="sr-only">Tick {c.name}</span></label></td>
                <td><Link href={`/contacts/${c.id}`} className="link font-medium">{c.name}</Link>{c.title && <p className="hint">{c.title}</p>}</td>
                <td data-l="Company">{c.company || <span className="hint">Not set</span>}</td>
                <td data-l="Closeness"><PathTag strength={c.relationship_strength} /></td>
                <td data-l="Roles there">{at ? <Link href={`/contacts?view=graph&company=${encodeURIComponent(at.key)}`} className="link">{at.roles.length} {at.roles.length === 1 ? "role" : "roles"}</Link> : <span className="hint">None</span>}</td>
                <td data-l="From"><span className="hint">{SOURCE_LABEL[c.source]}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </form>
  );
}
