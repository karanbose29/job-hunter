import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { JobFields } from "@/components/JobFields";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { isUnnamed } from "@/lib/unnamed";
import { getJobWithApplication } from "@/lib/services/applications";
import { deleteJobAction, editJobAction } from "../actions";

export default async function EditJobPage({ params, searchParams }: PageProps<"/jobs/[id]/edit">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const found = await getJobWithApplication({ supabase, userId: user.id }, id);
  if (!found) notFound();
  const { job } = found;
  // A job saved from a bare link opens with empty title and company boxes, ready to type.
  const unnamed = isUnnamed(job.company);

  return (
    <section className="max-w-3xl space-y-6">
      <div>
        <Link href={`/jobs/${id}`} className="hint hover:underline">← Back to job</Link>
        <h1>Edit job</h1>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      <form action={editJobAction} className="card grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="job_id" value={id} />
        {unnamed && <p className="notice notice-warn sm:col-span-2" role="status">Saved from a link only. Add the job title and company from the job page.</p>}
        <JobFields values={unnamed ? { ...job, title: "", company: "" } : job} />
        <p className="hint sm:col-span-2">If you change the description, the fit check is cleared so you can run it again on the new text.</p>
        <div className="flex gap-2">
          <SubmitButton className="btn btn-primary">Save changes</SubmitButton>
          <Link href={`/jobs/${id}`} className="btn">Cancel</Link>
        </div>
      </form>

      <form action={deleteJobAction} className="card space-y-3 border-bad" aria-labelledby="delete-job">
        <input type="hidden" name="job_id" value={id} />
        <h2 id="delete-job">Delete this job</h2>
        <p className="text-sm">
          This removes the job from your board along with its notes, timeline, fit check and prepared documents.
          It cannot be undone. If you only want it off your active list, move it to <strong>Closed</strong> instead.
        </p>
        <label className="flex gap-2 items-start text-sm">
          <input type="checkbox" name="confirm" value="yes" required className="mt-1" />
          <span>Yes, delete {job.title} at {job.company} and everything attached to it.</span>
        </label>
        <SubmitButton className="btn btn-danger">Delete job</SubmitButton>
      </form>
    </section>
  );
}
