import Link from "next/link";
import { ContactFields } from "@/components/ContactFields";
import { SubmitButton } from "@/components/SubmitButton";
import { shortDate, todayInIndia } from "@/lib/dates";
import { CONTACT_ROLES, OPTIONS_MAX, REFERRAL_LABEL, REFERRAL_STATUSES, ROLE_LABEL, type Contact, type ContactRole, type Person, type ReferralStatus } from "@/lib/services/crm";
import { addPersonAction, removePersonAction, updatePersonAction } from "@/app/contacts/actions";

export function RoleSelect({ id, value }: { id: string; value?: ContactRole }) {
  return (
    <select id={id} name="role" defaultValue={value ?? "recruiter"} className="input">
      {CONTACT_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
    </select>
  );
}

/** Role, referral status and last contact for one person on one job. */
export function PersonForm({ linkId, role, referral, lastContacted, back, idPrefix }: {
  linkId: string; role: ContactRole; referral: ReferralStatus | null; lastContacted: string | null; back: string; idPrefix: string;
}) {
  const today = todayInIndia();
  return (
    <form action={updatePersonAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="link_id" value={linkId} />
      <div><label htmlFor={`${idPrefix}-role`} className="label">Role</label><RoleSelect id={`${idPrefix}-role`} value={role} /></div>
      {role === "referrer" && (
        <div>
          <label htmlFor={`${idPrefix}-ref`} className="label">Referral</label>
          <select id={`${idPrefix}-ref`} name="referral_status" defaultValue={referral ?? "not_asked"} className="input">
            {REFERRAL_STATUSES.map((s) => <option key={s} value={s}>{REFERRAL_LABEL[s]}</option>)}
          </select>
        </div>
      )}
      <div><label htmlFor={`${idPrefix}-last`} className="label">Last in touch</label><input id={`${idPrefix}-last`} name="last_contacted_on" type="date" max={today} defaultValue={lastContacted ?? ""} className="input" /></div>
      <SubmitButton className="btn text-sm">Save</SubmitButton>
      <SubmitButton formAction={removePersonAction} className="btn text-sm">Remove from job</SubmitButton>
    </form>
  );
}

/** The people on this application, and adding someone: from contacts or new. */
export function PeopleCard({ jobId, people, options, back }: {
  jobId: string; people: Person[]; options: Pick<Contact, "id" | "name" | "company">[]; back: string;
}) {
  const onJob = new Set(people.map((p) => p.contact.id));
  const available = options.filter((o) => !onJob.has(o.id));
  const today = todayInIndia();
  return (
    <section className="card space-y-3" aria-labelledby="people-h">
      <h2 id="people-h">People</h2>
      {people.length === 0 && <p className="hint text-sm">Recruiters, hiring managers, referrers and interviewers for this job. Only you see them; Job Hunter never contacts anyone.</p>}
      <ul className="space-y-3">
        {people.map((p) => (
          <li key={p.id} className="space-y-1">
            <p>
              <Link href={`/contacts/${p.contact.id}`} className="link font-medium">{p.contact.name}</Link>
              <span className="hint text-sm"> · {ROLE_LABEL[p.role]}{p.referral_status ? `: ${REFERRAL_LABEL[p.referral_status]}` : ""}</span>
            </p>
            {(p.contact.title || p.contact.company) && <p className="hint text-sm">{[p.contact.title, p.contact.company].filter(Boolean).join(", ")}</p>}
            {p.last_contacted_on && <p className="hint text-sm">Last in touch {shortDate(p.last_contacted_on, today)}</p>}
            <details>
              <summary className="cursor-pointer hint text-sm">Change<span className="sr-only"> {p.contact.name}</span></summary>
              <div className="mt-2"><PersonForm linkId={p.id} role={p.role} referral={p.referral_status} lastContacted={p.last_contacted_on} back={back} idPrefix={`p-${p.id}`} /></div>
            </details>
          </li>
        ))}
      </ul>
      <details>
        <summary className="cursor-pointer text-sm font-medium">Add someone</summary>
        <div className="space-y-4 mt-3">
          {available.length > 0 && (
            <form action={addPersonAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="job_id" value={jobId} />
              <div className="flex-1 min-w-40">
                <label htmlFor="pick-contact" className="label">From your contacts</label>
                <select id="pick-contact" name="contact_id" required className="input w-full">
                  {available.map((o) => <option key={o.id} value={o.id}>{o.name}{o.company ? `, ${o.company}` : ""}</option>)}
                </select>
              </div>
              <div><label htmlFor="pick-role" className="label">Role</label><RoleSelect id="pick-role" /></div>
              <SubmitButton className="btn text-sm">Add</SubmitButton>
              {options.length >= OPTIONS_MAX && <p className="hint text-sm basis-full">People at this company come first. You have more contacts than fit here; the rest are on <Link href="/contacts?view=table" className="link">Referrals</Link>.</p>}
            </form>
          )}
          <form action={addPersonAction} className="space-y-2">
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="job_id" value={jobId} />
            <p className="text-sm font-medium">{available.length > 0 ? "Or someone new" : "Someone new"}</p>
            <ContactFields idPrefix="new-person" compact />
            <div className="flex flex-wrap items-end gap-2">
              <div><label htmlFor="new-person-role" className="label">Role</label><RoleSelect id="new-person-role" /></div>
              <SubmitButton className="btn text-sm">Add</SubmitButton>
            </div>
          </form>
        </div>
      </details>
    </section>
  );
}
