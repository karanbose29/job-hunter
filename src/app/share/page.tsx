import { randomUUID } from "node:crypto";
import Link from "next/link";
import { InstallApp } from "@/components/InstallApp";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { readShared, shareKind } from "@/lib/share";
import { trackEvent } from "@/lib/analytics-server";
import { addJobAction } from "@/app/track/actions";

export const metadata = { title: "Save jobs from other apps · Job Hunter" };

/**
 * Where a job shared from another app lands (Share → Job Hunter on Android). The title, company
 * and link are guessed from what was shared, for the candidate to check and save in one tap.
 * Job Hunter keeps the link only; it never opens the page behind it.
 */
export default async function SharePage({ searchParams }: PageProps<"/share">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const shared = readShared({ title: one("title"), text: one("text"), url: one("url"), company: one("company"), place: one("place"), role: one("role") });
  const nothing = !shared.title && !shared.source_url;
  // Only a link came: it can be saved now and named later.
  const linkOnly = !shared.title && !!shared.source_url && !shared.notAJob;
  // A title read from a link without its company (iimjobs): the company can be added later too.
  const kind = shareKind(shared);
  if (!nothing) await trackEvent({ supabase, userId: user.id }, "share_opened", kind);
  const companyLater = linkOnly || (!!shared.title && !shared.company && !!shared.source_url && !shared.notAJob);
  return (
    <section className="max-w-xl space-y-4">
      <h1>{nothing ? "Save jobs from other apps" : "Save this job"}</h1>
      {nothing ? (
        <div className="card space-y-3">
          <p>Seen a job in LinkedIn, Naukri or another app? Send it here with the Share button, and it lands on your board.</p>
          <InstallApp />
          <h2 className="text-base">On Android</h2>
          <ol className="list-decimal pl-5 space-y-1">
            <li>In Chrome, tap <strong>Install app</strong> here. If no button shows, tap the ⋮ menu, scroll down past Translate, and tap <strong>Add to Home screen</strong>, then <strong>Install</strong>.</li>
            <li>In the other app, open a job, tap <strong>Share</strong> and choose <strong>Job Hunter</strong>.</li>
            <li>Check the title and company, and tap <strong>Save to board</strong>.</li>
          </ol>
          <h2 className="text-base">On iPhone</h2>
          <p className="hint">You can add Job Hunter to your Home Screen from Safari&apos;s Share menu, but iPhones do not yet let web apps appear in other apps&apos; Share menus. Use <Link href="/jobs/new" className="link">Add job</Link> for now.</p>
          <h2 className="text-base">On a laptop or desktop</h2>
          <p>Use the <Link href="/extension" className="link">Job Hunter Chrome extension</Link>: save the job page you are on, and copy your approved answers into application forms.</p>
          <p className="hint text-sm">Job Hunter keeps only what you share: the link and the words with it. It never opens or reads the page.</p>
        </div>
      ) : (
        <form action={addJobAction} className="card space-y-3">
          <input type="hidden" name="request_id" value={randomUUID()} />
          <input type="hidden" name="from_share" value={`${kind.site}:${kind.filled}`} />
          {shared.notAJob ? (
            <p className="notice notice-warn m-0" role="status">This page does not look like a job on {shared.notAJob}. Open the job itself, then send it again. Or fill in the job here.</p>
          ) : (
            shared.title ? (
              <p className="hint text-sm">{shared.company ? "Filled in from what you shared. Check it, then save." : companyLater ? "Filled in from the link. Add the company if you know it, or save now and add it later." : "Check the title and company, then save."} {shared.description ? "" : "Add the job description below to check your fit."}</p>
            ) : (
              <p className="notice notice-warn m-0" role="status" data-testid="link-only">Your app sent only the link. Type the job title and company from the job page, or save it now and add them later from your board.</p>
            )
          )}
          <div><label htmlFor="title" className="label">Job title{linkOnly ? "" : " *"}</label><input id="title" name="title" required={!linkOnly} maxLength={300} defaultValue={shared.title} className="input w-full" autoFocus={!shared.title && !shared.notAJob} /></div>
          <div><label htmlFor="company" className="label">Company{companyLater ? "" : " *"}</label><input id="company" name="company" required={!companyLater} maxLength={300} defaultValue={shared.company} className="input w-full" /></div>
          <div><label htmlFor="location" className="label">Location</label><input id="location" name="location" maxLength={300} defaultValue={shared.location} className="input w-full" placeholder="For example, Bengaluru (hybrid)" /></div>
          <div>
            <label htmlFor="source_url" className="label">Link</label>
            <input id="source_url" name="source_url" type="url" defaultValue={shared.notAJob ? "" : shared.source_url} className="input w-full" />
            <p className="hint text-sm">Saved as a reference only. Job Hunter does not open or read the page.</p>
          </div>
          {shared.description ? (
            <div>
              <label htmlFor="description" className="label">Description</label>
              <textarea id="description" name="description" maxLength={30000} defaultValue={shared.description} className="textarea" style={{ minHeight: "10rem" }} />
              <p className="hint text-sm">From the page: the text you selected, or the job&apos;s description.</p>
            </div>
          ) : (
            <details>
              <summary className="link cursor-pointer text-sm">Add the job description, for the fit check</summary>
              <div className="pt-2">
                <label htmlFor="description" className="sr-only">Description</label>
                <textarea id="description" name="description" maxLength={30000} className="textarea" style={{ minHeight: "10rem" }} placeholder="Copy the description from the job's page and paste it here." />
              </div>
            </details>
          )}
          <SubmitButton className="btn btn-primary w-full">Save to board</SubmitButton>
        </form>
      )}
      <p className="text-sm"><Link href="/track" className="link">Back to your board</Link></p>
    </section>
  );
}
