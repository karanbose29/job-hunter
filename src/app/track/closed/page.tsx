import Link from "next/link";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { requireUser } from "@/lib/auth";
import { listStage } from "@/lib/services/applications";
import { OUTCOME_LABEL } from "@/lib/services/types";
import { reopenAction } from "../actions";

export const metadata = { title: "Closed jobs · Job Hunter" };

const fmt = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** Applications that have ended, whatever the outcome, each with a way back to the board. */
export default async function ClosedJobsPage({ searchParams }: PageProps<"/track/closed">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const list = await listStage({ supabase, userId: user.id }, "closed", sp.page, sp.page_dir);
  return (
    <section className="track-page space-y-4">
      <div>
        <Link href="/track" className="hint hover:underline">← Track</Link>
        <h1>Closed jobs</h1>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {list.total === 0 ? <p className="card">Nothing closed yet. When you close an application on Track, it is kept here.</p> : (
        <>
          <p className="hint">Kept here until you delete them. Reopen one to put it back on Track.</p>
          <table className="track-table">
            <caption className="sr-only">Closed applications</caption>
            <thead><tr><th scope="col">Role</th><th scope="col">Outcome</th><th scope="col">Note</th><th scope="col">Closed</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {list.rows.map((c) => (
                <tr key={c.id}>
                  <td><Link href={`/jobs/${c.job.id}`} className="font-semibold hover:underline">{c.job.title}</Link><br /><span className="hint">{c.job.company}</span></td>
                  <td data-l="Outcome">{c.close_outcome
                    ? <span className={`tag ${c.close_outcome === "accepted" ? "tag-ok" : c.close_outcome === "rejected" ? "tag-bad" : ""}`}>{OUTCOME_LABEL[c.close_outcome]}</span>
                    : <span className="hint">Not recorded</span>}</td>
                  <td data-l="Note">{c.closed_reason ?? <span className="hint">None</span>}</td>
                  <td data-l="Closed">{fmt(c.stage_changed_at)}</td>
                  <td>
                    <form action={reopenAction}>
                      <input type="hidden" name="application_id" value={c.id} />
                      <input type="hidden" name="back" value="/track/closed" />
                      <button className="btn text-sm" aria-label={`Reopen ${c.job.title}, ${c.job.company}`}>Reopen</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager path="/track/closed" param="page" older={list.older} newer={list.newer} current={sp} label="Closed jobs" />
        </>
      )}
    </section>
  );
}
