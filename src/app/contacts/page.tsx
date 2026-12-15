import Link from "next/link";
import { ContactFields } from "@/components/ContactFields";
import { ContactsTable } from "@/components/contacts/ContactsTable";
import { ImportContacts } from "@/components/contacts/ImportContacts";
import { KeptMatches } from "@/components/contacts/KeptMatches";
import { ReferralGraph } from "@/components/contacts/ReferralGraph";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { pickFacts } from "@/lib/prep/drafts";
import { CONTACTS_MAX, listContacts } from "@/lib/services/crm";
import { getApprovedProfile } from "@/lib/services/profile";
import { companyParam, contactCounts, referralPaths, SOURCE_LABEL, targetCompanies, type AskProfile, type ImportSource } from "@/lib/services/referrals";
import { removeImportedAction, saveContactAction } from "./actions";

export const metadata = { title: "Referrals · Job Hunter" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const q = one(sp.q);
  const noCompany = sp.company === "none";
  const [profile, counts] = await Promise.all([getApprovedProfile(ctx), contactCounts(ctx)]);
  const targets = await targetCompanies(ctx, profile?.id ?? null);
  const paths = await referralPaths(ctx, targets);

  const empty = counts.total === 0;
  const adding = sp.add === "1";
  const importing = sp.import === "1" || (empty && !adding);
  // The graph opens first once it has something to show; a search or a page of the list is the table.
  const asked = sp.view === "graph" || sp.view === "table" ? sp.view : null;
  const view = asked ?? (q || noCompany || sp.c || !paths.some((p) => p.best !== null) ? "table" : "graph");
  const page = view === "table" ? await listContacts(ctx, q, sp.c as string | undefined, sp.c_dir as string | undefined, noCompany) : null;
  const ask: AskProfile | null = profile && { full_name: profile.data.full_name, phone: profile.data.phone, facts: pickFacts(profile.data) };
  const imported = (Object.entries(counts.imported) as [ImportSource, number][]).filter(([, n]) => n > 0);
  const here = `/contacts?${new URLSearchParams({ view: "table", ...(q && { q }), ...(noCompany && { company: "none" }), ...(one(sp.c) && { c: one(sp.c) }), ...(one(sp.c_dir) && { c_dir: one(sp.c_dir) }) })}`;

  return (
    <section className="track-page">
      <div className="track-bar">
        <h1>Referrals</h1>
        <div className="track-end">
          {!importing && <Link href="/contacts?import=1" className="btn">Import contacts</Link>}
          {!adding && <Link href="/contacts?add=1" className="btn">Add a contact</Link>}
        </div>
      </div>
      <div className="space-y-5">
        <div className="max-w-3xl space-y-1">
          <p>See who you know at the companies you are looking at, and draft a request for a referral.{view === "table" && !empty && !importing && !adding && <> <Link href="/contacts?view=graph" className="link">Open your referral network</Link></>}</p>
          <p className="hint">Only you see your contacts, and Job Hunter never messages anyone.</p>
        </div>
        <Flash ok={sp.ok} err={sp.err} />
        {!importing && <KeptMatches targets={targets.map(({ key, name }) => ({ key, name }))} userId={user.id} />}
        {empty && importing && (
          <div className="card max-w-3xl"><ol className="list-decimal pl-5 space-y-1" aria-label="How referrals work">
            <li>Import your contacts, or add people one at a time.</li>
            <li>We match them to companies where you have saved a job or have a match.</li>
            <li>Choose someone, and we draft a request for you to edit and send yourself.</li>
          </ol></div>
        )}
        {importing && (
          <div className="max-w-3xl space-y-3">
            <ImportContacts targets={targets.map(({ key, name }) => ({ key, name }))} userId={user.id} total={counts.total} max={CONTACTS_MAX} />
            {imported.map(([source, n]) => (
              <details key={source} className="text-sm">
                <summary className="cursor-pointer">Remove contacts imported from {SOURCE_LABEL[source]} ({n.toLocaleString("en-IN")})</summary>
                <form action={removeImportedAction} className="card mt-2 space-y-3">
                  <input type="hidden" name="source" value={source} />
                  <input type="hidden" name="back" value="/contacts?import=1" />
                  <p className="hint">People you put on a job, gave a task, or wrote notes about are kept.</p>
                  <label className="flex items-start gap-2"><input type="checkbox" name="confirm" value="yes" required className="mt-1" /><span>Yes, remove them.</span></label>
                  <SubmitButton className="btn btn-danger">Remove</SubmitButton>
                </form>
              </details>
            ))}
            {!empty && <Link href="/contacts" className="btn">Close</Link>}
          </div>
        )}
        {adding && (
          <section aria-labelledby="add-h" className="card max-w-3xl">
            <h2 id="add-h">Add a contact</h2>
            <form action={saveContactAction} className="space-y-3 mt-3">
              <input type="hidden" name="back" value="/contacts?add=1" />
              <ContactFields idPrefix="new" />
              <div className="flex gap-2">
                <SubmitButton className="btn btn-primary">Add contact</SubmitButton>
                <Link href="/contacts" className="btn">Cancel</Link>
              </div>
            </form>
          </section>
        )}
        {!empty && !importing && !adding && (
          <>
            <nav aria-label="Show contacts as" className="seg">
              <Link href="/contacts?view=graph" aria-current={view === "graph" ? "page" : undefined}>Referral network</Link>
              <Link href="/contacts?view=table" aria-current={view === "table" ? "page" : undefined}>All contacts<span className="seg-count"> {counts.total.toLocaleString("en-IN")}</span></Link>
            </nav>
            {counts.noCompany > 0 && !noCompany && (
              <p className="text-sm">{counts.noCompany.toLocaleString("en-IN")} {counts.noCompany === 1 ? "person has" : "people have"} no company, so they cannot be matched to a job. <Link href="/contacts?view=table&company=none" className="link">Set companies</Link></p>
            )}
            {view === "graph" && (paths.length === 0 ? (
              <div className="card max-w-3xl space-y-3">
                <p>There are no companies to show yet. They come from jobs you save and jobs matched to your profile.</p>
                <Link href={profile ? "/hunt" : "/profile"} className="btn btn-primary">{profile ? "Find jobs" : "Set up your profile"}</Link>
              </div>
            ) : <ReferralGraph key={companyParam(sp.company)} paths={paths} profile={ask} initial={companyParam(sp.company)} />)}
            {page && (
              <>
                <form className="flex flex-wrap items-end gap-2 max-w-3xl" role="search">
                  <input type="hidden" name="view" value="table" />
                  {noCompany && <input type="hidden" name="company" value="none" />}
                  <div className="flex-1 min-w-48">
                    <label htmlFor="q" className="label">Search{noCompany && " people with no company"}</label>
                    <input id="q" name="q" type="search" defaultValue={q} maxLength={80} className="input w-full" placeholder="Name, company, role or email" />
                  </div>
                  <button className="btn">Search</button>
                  {(q || noCompany) && <Link href="/contacts?view=table" className="btn">Show everyone</Link>}
                </form>
                {page.rows.length === 0 ? <p className="hint">{q ? "No contacts match." : noCompany ? "Everyone has a company." : "No contacts here."}</p>
                  : <ContactsTable key={here} rows={page.rows} targets={targets} back={here} />}
                <Pager path="/contacts" param="c" older={page.older} newer={page.newer} current={sp} label="Contacts" />
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
