import Link from "next/link";
import { ContactFields } from "@/components/ContactFields";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { SubmitButton } from "@/components/SubmitButton";
import { TrackHeader } from "@/components/track/TrackHeader";
import { requireUser } from "@/lib/auth";
import { countOpenTasks, listContacts } from "@/lib/services/crm";
import { saveContactAction } from "./actions";

export const metadata = { title: "Contacts · Job Hunter" };

export default async function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const q = typeof sp.q === "string" ? sp.q : "";
  const ctx = { supabase, userId: user.id };
  const [page, tasks] = await Promise.all([listContacts(ctx, q, sp.c as string | undefined, sp.c_dir as string | undefined), countOpenTasks(ctx)]);
  const adding = sp.add === "1" || (page.rows.length === 0 && !q);
  return (
    <section className="track-page">
      <TrackHeader tab="contacts" tasks={tasks}>
        {!adding && <Link href="/contacts?add=1" className="btn btn-primary">Add a contact</Link>}
      </TrackHeader>
      <div className="max-w-4xl space-y-6">
        <p className="hint">People who can help with your search: recruiters, hiring managers, referrers. You add them yourself; Job Hunter never imports contacts or messages anyone.</p>
      <Flash ok={sp.ok} err={sp.err} />
      {adding && (
        <section aria-labelledby="add-h" className="card">
          <h2 id="add-h">Add a contact</h2>
          <form action={saveContactAction} className="space-y-3 mt-3">
            <input type="hidden" name="back" value="/contacts?add=1" />
            <ContactFields idPrefix="new" />
            <div className="flex gap-2">
              <SubmitButton className="btn btn-primary">Add contact</SubmitButton>
              {page.rows.length > 0 && <Link href="/contacts" className="btn">Cancel</Link>}
            </div>
          </form>
        </section>
      )}
      <form className="flex flex-wrap items-end gap-2" role="search">
        <div className="flex-1 min-w-48">
          <label htmlFor="q" className="label">Search</label>
          <input id="q" name="q" type="search" defaultValue={q} maxLength={80} className="input w-full" placeholder="Name, company, role or email" />
        </div>
        <button className="btn">Search</button>
        {q && <Link href="/contacts" className="btn">Clear</Link>}
      </form>
      {page.rows.length === 0 ? (
        <p className="hint">{q ? "No contacts match." : "No contacts yet. Add one here, or from the People card on a job."}</p>
      ) : (
        <ul className="card divide-y divide-border !p-0">
          {page.rows.map((c) => (
            <li key={c.id} className="px-4 py-3">
              <Link href={`/contacts/${c.id}`} className="link font-medium">{c.name}</Link>
              {(c.title || c.company) && <span className="hint"> · {[c.title, c.company].filter(Boolean).join(", ")}</span>}
              {c.how_we_know && <p className="hint text-sm">{c.how_we_know}</p>}
            </li>
          ))}
        </ul>
      )}
      <Pager path="/contacts" param="c" older={page.older} newer={page.newer} current={sp} label="Contacts" />
      </div>
    </section>
  );
}
