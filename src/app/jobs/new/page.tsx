import { Flash } from "@/components/Flash";
import { requireUser } from "@/lib/auth";
import { addJobAction } from "@/app/track/actions";

export default async function NewJobPage({ searchParams }: PageProps<"/jobs/new">) {
  const sp = await searchParams;
  await requireUser();
  return (
    <section className="max-w-3xl space-y-4">
      <h1>Add a job</h1>
      <p className="hint">Paste the job details yourself. Job Hunter does not fetch or copy pages from job sites.</p>
      <Flash ok={sp.ok} err={sp.err} />
      <form action={addJobAction} className="card grid gap-3 sm:grid-cols-2">
        <div><label htmlFor="title" className="label">Job title *</label><input id="title" name="title" required maxLength={300} className="input" /></div>
        <div><label htmlFor="company" className="label">Company *</label><input id="company" name="company" required maxLength={300} className="input" /></div>
        <div><label htmlFor="location" className="label">Location</label><input id="location" name="location" className="input" placeholder="Bengaluru (Hybrid)" /></div>
        <div><label htmlFor="compensation" className="label">Pay, if stated</label><input id="compensation" name="compensation" className="input" placeholder="₹25–30 LPA" /></div>
        <div className="sm:col-span-2">
          <label htmlFor="source_url" className="label">Link to the job or application page</label>
          <input id="source_url" name="source_url" type="url" className="input" placeholder="https://" />
          <p className="hint">Saved as a reference only. We do not read the page.</p>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="description" className="label">Job description</label>
          <textarea id="description" name="description" className="textarea" style={{ minHeight: "14rem" }} placeholder="Paste the full description, including requirements." />
        </div>
        <div><button className="btn btn-primary">Save to board</button></div>
      </form>
    </section>
  );
}
