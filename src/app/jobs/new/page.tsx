import { randomUUID } from "node:crypto";
import { Flash } from "@/components/Flash";
import { JobFields } from "@/components/JobFields";
import { SubmitButton } from "@/components/SubmitButton";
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
        {/* One id per form view, so a double submit or retry adds the job only once. */}
        <input type="hidden" name="request_id" value={randomUUID()} />
        <JobFields />
        <div><SubmitButton className="btn btn-primary">Save to board</SubmitButton></div>
      </form>
    </section>
  );
}
