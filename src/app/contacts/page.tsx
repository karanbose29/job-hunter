import Link from "next/link";
import { ContactFields } from "@/components/ContactFields";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { listContacts } from "@/lib/services/crm";
import { saveContactAction } from "./actions";

export const metadata = { title: "Contacts · Job Hunter" };

export default async function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const q = typeof sp.q === "string" ? sp.q : "";
  const page = await listContacts({ supabase, userId: user.id }, q, sp.c as string | undefined, sp.c_dir as string | undefined);
  return (
    <section className="space-y-6">
      <div>
        <h1>Contacts</h1>
        <p className="hint">People who can help with your search: recruiters, hiring managers, referrers. You add them yourself; Job Hunter never imports contacts or messages anyone.</p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      <form className="flex flex-wrap items-end gap-2" role="search">
        <div className="flex-1 min-w-48">
          <label htmlFor="q" className="label">Search</label>
          <input id="q" name="q" type="search" defaultValue={q} maxLength={80} className="input w-full" placeholder="Name, company, role or email" />
        </div>
        <button className="btn">Search</button>
        {q && <Link href="/contacts" className="btn">Clear</Link>}
      </form>
      {page.rows.length === 0 ? (
        <p className="hint">{q ? "No contacts match." : "No contacts yet. Add one below, or from the People card on a job."}</p>
      ) : (
        <ul className="card divide-y divide-border p-0">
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
      <details className="card" open={page.rows.length === 0 && !q}>
        <summary className="cursor-pointer font-medium">Add a contact</summary>
        <form action={saveContactAction} className="space-y-3 mt-3">
          <input type="hidden" name="back" value="/contacts" />
          <ContactFields idPrefix="new" />
          <SubmitButton className="btn btn-primary">Add contact</SubmitButton>
        </form>
      </details>
    </section>
  );
}
