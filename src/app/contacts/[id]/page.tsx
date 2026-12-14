import Link from "next/link";
import { notFound } from "next/navigation";
import { ContactFields } from "@/components/ContactFields";
import { Flash } from "@/components/Flash";
import { PersonForm } from "@/components/People";
import { SubmitButton } from "@/components/SubmitButton";
import { AddTaskForm, GroupedTasks } from "@/components/Tasks";
import { requireUser } from "@/lib/auth";
import { getContact, REFERRAL_LABEL, ROLE_LABEL } from "@/lib/services/crm";
import { STAGE_LABEL } from "@/lib/services/types";
import { deleteContactAction, saveContactAction } from "../actions";

export const metadata = { title: "Contact · Job Hunter" };

export default async function ContactPage({ params, searchParams }: PageProps<"/contacts/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const found = await getContact({ supabase, userId: user.id }, id);
  if (!found) notFound();
  const { contact: c, jobs, tasks } = found;
  const back = `/contacts/${c.id}`;
  return (
    <section className="space-y-6">
      <div>
        <Link href="/contacts" className="link text-sm">← Referrals</Link>
        <h1>{c.name}</h1>
        {(c.title || c.company) && <p className="hint">{[c.title, c.company].filter(Boolean).join(", ")}</p>}
        <p className="flex flex-wrap gap-3 text-sm mt-1">
          {c.email && <a href={`mailto:${encodeURIComponent(c.email).replace(/%40/g, "@")}`} className="link">{c.email}</a>}
          {c.phone && <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="link">{c.phone}</a>}
          {c.profile_url && <a href={c.profile_url} target="_blank" rel="noopener noreferrer nofollow" className="link">Profile ↗</a>}
        </p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      <section aria-labelledby="jobs-h" className="space-y-2">
        <h2 id="jobs-h">Jobs</h2>
        {jobs.length === 0 ? <p className="hint text-sm">Not on any job yet. Add them from the People card on a job.</p> : (
          <ul className="space-y-3">
            {jobs.map((j) => (
              <li key={j.id} className="card space-y-2">
                <p>
                  <Link href={`/jobs/${j.job.id}`} className="link font-medium">{j.job.title}</Link>
                  <span className="hint"> · {j.job.company} · {STAGE_LABEL[j.stage]} · {ROLE_LABEL[j.role]}{j.referral_status ? `: ${REFERRAL_LABEL[j.referral_status]}` : ""}</span>
                </p>
                <PersonForm linkId={j.id} role={j.role} referral={j.referral_status} lastContacted={j.last_contacted_on} back={back} idPrefix={`j-${j.id}`} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="tasks-h" className="card space-y-3">
        <h2 id="tasks-h">Tasks</h2>
        {tasks.length > 0 && <GroupedTasks tasks={tasks} back={back} />}
        <AddTaskForm back={back} contactId={c.id} idPrefix="contact-task" />
      </section>

      <details className="card">
        <summary className="cursor-pointer font-medium">Edit details</summary>
        <form action={saveContactAction} className="space-y-3 mt-3">
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="back" value={back} />
          <ContactFields c={c} idPrefix="edit" />
          <div className="flex flex-wrap gap-2">
            <SubmitButton className="btn btn-primary">Save</SubmitButton>
          </div>
        </form>
      </details>
      {!c.how_we_know && !c.notes ? null : (
        <section className="card space-y-2" aria-labelledby="notes-h">
          <h2 id="notes-h">Notes</h2>
          {c.how_we_know && <p className="text-sm"><span className="hint">How you know them:</span> {c.how_we_know}</p>}
          {c.notes && <p className="text-sm whitespace-pre-wrap">{c.notes}</p>}
        </section>
      )}
      <form action={deleteContactAction} className="card space-y-3 border-bad" aria-labelledby="delete-contact">
        <input type="hidden" name="id" value={c.id} />
        <input type="hidden" name="back" value={back} />
        <h2 id="delete-contact">Delete this contact</h2>
        <p className="hint text-sm">Takes them off every job. Their tasks are kept, without the name.</p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="confirm" value="yes" required className="mt-1" />
          <span>Yes, delete {c.name}.</span>
        </label>
        <SubmitButton className="btn btn-danger">Delete contact</SubmitButton>
      </form>
    </section>
  );
}
