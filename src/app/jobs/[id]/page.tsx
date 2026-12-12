import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmBanner, ConfirmSubmitted } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { HandoffPanel } from "@/components/HandoffPanel";
import { OpenEmployerSite } from "@/components/OpenEmployerSite";
import { Pager } from "@/components/Pager";
import { StageForm } from "@/components/StageForm";
import { requireUser } from "@/lib/auth";
import { bannerDue, columnOf, getJobWithApplication, listTimeline, needsConfirmation } from "@/lib/services/applications";
import { MessageDrafts } from "@/components/MessageDrafts";
import { PeopleCard } from "@/components/People";
import { AddTaskForm, GroupedTasks } from "@/components/Tasks";
import { contactOptions, listPeople, openTasks } from "@/lib/services/crm";
import { listDrafts } from "@/lib/services/prep";
import { cvForDocument, latestAssessment, listDocuments, type DocumentVersion, type SourceFact } from "@/lib/services/documents";
import { getApprovedProfile } from "@/lib/services/profile";
import { OUTCOME_LABEL, STAGE_LABEL } from "@/lib/services/types";
import { ASSESSMENT_METHOD } from "@/lib/fit/assess";
import { addNoteAction, followedUpAction, nextActionAction, roundAction } from "@/app/track/actions";
import { approveDocAction, assessAction, documentUseAction } from "./actions";

const EVENT_LABEL: Record<string, string> = {
  created: "Saved to board", stage_changed: "Moved", employer_site_opened: "Opened employer site",
  submission_confirmed: "You confirmed you submitted", did_not_apply: "You said you didn't apply",
  still_working: "You said you were still working on it", next_action_set: "Next action updated",
  job_edited: "Job details edited", submission_retracted: "Moved back, so the earlier submission record was cleared", document_marked_used: "You marked a document as used",
  document_unmarked: "You unmarked a document as used", followed_up: "You followed up", round_changed: "Interview round updated",
};
const historyDetail = (d: { reason?: string; outcome?: string; round?: string } | null) => {
  const parts = [d?.outcome && OUTCOME_LABEL[d.outcome as keyof typeof OUTCOME_LABEL], d?.round, d?.reason].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
};

function Checks({ checks }: { checks: { severity: string; message: string }[] }) {
  if (checks.length === 0) return <p className="hint">Our checks raised nothing here. They look for common problems and can miss others, so compare it with your facts.</p>;
  return (
    <ul className="text-sm space-y-1">
      {checks.map((c, i) => (
        <li key={i} className={c.severity === "block" ? "text-bad" : "text-warn"}>{c.severity === "block" ? "Blocked: " : "Check: "}{c.message}</li>
      ))}
    </ul>
  );
}

function Sources({ sources }: { sources?: SourceFact[] }) {
  if (!sources?.length) return null;
  return (
    <ul className="hint list-none space-y-0.5">
      {sources.map((f) => <li key={f.id}>Your fact {f.id}: {f.text}</li>)}
    </ul>
  );
}

function DocumentCard({ doc, jobId, currentJob, unplaced }: { doc: DocumentVersion; jobId: string; currentJob: { title: string; company: string; location: string | null }; unplaced?: number }) {
  const c = doc.content;
  const snap = c.job;
  const jobChanged = snap && (snap.title !== currentJob.title || snap.company !== currentJob.company || (snap.location ?? null) !== (currentJob.location ?? null));
  const meta = (
    <p className="hint">
      {doc.kind === "cover_letter" ? "Cover letter" : "CV wording"} · from your own AI app{doc.reported_provider ? ` (${doc.reported_provider}, as you reported)` : ""} ·{" "}
      {doc.status === "approved" ? (doc.usage_label === "submitted" ? "You marked this as used in your application" : "Prepared, not marked as used") : "Draft, not approved"}
    </p>
  );
  const changedNote = jobChanged ? (
    <p className="notice notice-warn">Prepared for this job as it was then: {snap.title} at {snap.company}{snap.location ? `, ${snap.location}` : ""}. The job has been edited since.</p>
  ) : !snap ? (
    <p className="hint">Prepared before Job Hunter recorded the job&apos;s details with each document, so we cannot show which version of the job it was written for. Downloads name the job as it is now.</p>
  ) : null;
  if (doc.status === "approved") {
    return (
      <div className="card space-y-2">
        {meta}
        {changedNote}
        {doc.kind === "cv_wording" && (
          <p className="hint text-sm">
            The complete CV is your approved profile from when this was prepared, with the lines you accepted. Your original CV and profile are not changed.
            {unplaced ? ` ${unplaced} accepted ${unplaced === 1 ? "line does not match a line" : "lines do not match lines"} in that profile exactly, so ${unplaced === 1 ? "it is" : "they are"} left out of the CV; ${unplaced === 1 ? "it is" : "they are"} on the wording sheet.` : ""}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {doc.kind === "cv_wording" ? (
            <>
              <a href={`/jobs/${jobId}/documents/${doc.id}?format=cv`} className="btn btn-primary">Complete CV (Word)</a>
              <a href={`/jobs/${jobId}/documents/${doc.id}?format=cv-txt`} className="btn">Complete CV (text)</a>
              <a href={`/jobs/${jobId}/documents/${doc.id}?format=docx`} className="btn">Wording sheet (Word)</a>
              <a href={`/jobs/${jobId}/documents/${doc.id}`} className="btn">Wording sheet (text)</a>
            </>
          ) : (
            <>
              <a href={`/jobs/${jobId}/documents/${doc.id}?format=docx`} className="btn btn-primary">Download Word (.docx)</a>
              <a href={`/jobs/${jobId}/documents/${doc.id}`} className="btn">Plain text (.txt)</a>
            </>
          )}
          <form action={documentUseAction}>
            <input type="hidden" name="job_id" value={jobId} />
            <input type="hidden" name="doc_id" value={doc.id} />
            <input type="hidden" name="used" value={doc.usage_label === "submitted" ? "no" : "yes"} />
            <button className="btn">{doc.usage_label === "submitted" ? "Unmark as used" : "I used this in my application"}</button>
          </form>
        </div>
      </div>
    );
  }
  return (
    <form action={approveDocAction} className="card space-y-3">
      <input type="hidden" name="job_id" value={jobId} />
      <input type="hidden" name="doc_id" value={doc.id} />
      {meta}
      {changedNote}
      {"items" in c ? (
        <ul className="space-y-3">
          {c.items.map((item, i) => {
            const blocked = item.checks.some((x) => x.severity === "block");
            return (
              <li key={i} className="border-t border-border pt-3 space-y-1">
                <label className="flex gap-2 items-start">
                  <input type="checkbox" name="accept" value={i} disabled={blocked} className="mt-1" />
                  <span>
                    {item.original && <span className="block hint line-through">{item.original}</span>}
                    <span className="block">{item.proposed}</span>
                    <span className="block hint">Based on {item.fact_ids.join(", ") || "no facts"}{item.reason ? ` · ${item.reason}` : ""}</span>
                  </span>
                </label>
                <Sources sources={item.sources} />
                <Checks checks={item.checks} />
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="space-y-2">
          <label htmlFor={`text-${doc.id}`} className="label">Cover letter (edit before approving)</label>
          <textarea id={`text-${doc.id}`} name="text" defaultValue={c.text} className="textarea" style={{ minHeight: "12rem" }} />
          <Sources sources={c.sources} />
          <Checks checks={c.checks} />
        </div>
      )}
      {"items" in c && <p className="hint">Nothing is ticked for you. Tick only the lines that are true for you, after comparing each with your facts.</p>}
      <button className="btn btn-primary">{"items" in c ? "Approve ticked lines" : "Approve"}</button>
    </form>
  );
}

const when = (at: string) => new Date(at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export default async function JobPage({ params, searchParams }: PageProps<"/jobs/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const found = await getJobWithApplication(ctx, id);
  if (!found) notFound();
  const { job, application: app } = found;
  const empty = { rows: [], older: null, newer: null };
  const [profile, assessment, docs, timeline] = await Promise.all([
    getApprovedProfile(ctx), latestAssessment(ctx, id), listDocuments(ctx, id, sp.docs, sp.docs_dir),
    app ? listTimeline(ctx, app.id, { events: sp.ev, eventsDir: sp.ev_dir, notes: sp.notes, notesDir: sp.notes_dir }) : Promise.resolve({ events: empty, notes: empty }),
  ]);
  const [drafts, people, options, tasks] = app
    ? await Promise.all([listDrafts(ctx, id), listPeople(ctx, app.id), contactOptions(ctx), openTasks(ctx, { applicationId: app.id })])
    : [null, [], [], []];
  // For each approved CV wording on this page, how many accepted lines could not be placed in the complete CV.
  const unplacedBy = new Map(await Promise.all(docs.rows.filter((d) => d.kind === "cv_wording" && d.status === "approved")
    .map(async (d) => [d.id, (await cvForDocument(ctx, d).catch(() => null))?.cv.unplaced.length ?? 0] as const)));
  const back = `/jobs/${id}`;
  const outdated = assessment && profile && assessment.profile_version_id !== profile.id;
  const oldMethod = assessment && assessment.result.method !== ASSESSMENT_METHOD;

  return (
    <section className="space-y-6">
      <div>
        <Link href="/track" className="hint hover:underline">← Track</Link>
        <div className="flex items-start gap-3">
          <h1 className="mr-auto">{job.title}</h1>
          <Link href={`/jobs/${id}/edit`} className="btn">Edit or delete</Link>
        </div>
        <p className="text-muted">{job.company}{job.location ? ` · ${job.location}` : ""}{job.compensation ? ` · ${job.compensation}` : ""}</p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {app && bannerDue(app) && <ConfirmBanner cards={[{ ...app, job: { id: job.id, title: job.title, company: job.company, location: job.location } }]} back={back} />}

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <section className="card space-y-3" aria-labelledby="fit">
            <div className="flex items-center gap-3">
              <h2 id="fit" className="mr-auto">Fit check</h2>
              {profile && (
                <form action={assessAction}>
                  <input type="hidden" name="job_id" value={id} />
                  <button className="btn">{assessment ? "Check again" : "Check fit"}</button>
                </form>
              )}
            </div>
            {!profile && <p className="hint">Approve your <Link href="/profile" className="link">profile</Link> first.</p>}
            {outdated && <p className="notice notice-warn">This check used an older version of your profile. Run it again.</p>}
            {!outdated && oldMethod && <p className="notice notice-warn">This check was made with an earlier, less careful version of the fit check. Run it again.</p>}
            {assessment && (
              <div className="space-y-3 text-sm">
                <p className="hint">Compares the wording of this description with your approved facts. It is not a prediction of whether you will be hired.</p>
                {assessment.result.stretch.is_stretch && <p className="notice notice-warn">{assessment.result.stretch.note}</p>}
                <div>
                  <h3 className="font-semibold text-ok">Strengths with evidence ({assessment.result.strengths.length})</h3>
                  <ul className="list-disc pl-5 space-y-1">
                    {assessment.result.strengths.map((s, i) => (
                      <li key={i}>{s.requirement}<br /><span className="hint">Evidence: {s.evidence.map((e) => `${e.fact_id ? e.fact_id + ": " : ""}${e.text}`).join(" | ")}</span></li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="font-semibold text-warn">Gaps ({assessment.result.gaps.length})</h3>
                  <ul className="list-disc pl-5 space-y-1">
                    {assessment.result.gaps.map((g, i) => <li key={i}>{g.requirement}<br /><span className="hint">{g.note}</span></li>)}
                  </ul>
                </div>
                {assessment.result.unknowns.length > 0 && (
                  <div>
                    <h3 className="font-semibold">Unknown</h3>
                    <ul className="list-disc pl-5 space-y-1">
                      {assessment.result.unknowns.map((u, i) => <li key={i}><strong>{u.topic}:</strong> {u.note}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          {profile && (
            <section className="card space-y-3" aria-labelledby="prep">
              <h2 id="prep">Prepare with your own AI app</h2>
              <HandoffPanel jobId={id} company={job.company} facts={profile.data.facts.map((f) => ({ id: f.id, text: f.text }))} hasName={!!profile.data.full_name} />
            </section>
          )}

          {drafts && <MessageDrafts jobId={id} drafts={drafts} approved={!!profile} recipients={people.filter((p) => p.contact.email).map((p) => ({ name: p.contact.name, email: p.contact.email }))} />}

          {(docs.rows.length > 0 || docs.newer) && (
            <section className="space-y-3" aria-labelledby="docs">
              <h2 id="docs">Prepared documents</h2>
              {docs.rows.map((d) => <DocumentCard key={d.id} doc={d} jobId={id} currentJob={job} unplaced={unplacedBy.get(d.id)} />)}
              <Pager path={back} param="docs" older={docs.older} newer={docs.newer} current={sp} label="Documents" />
            </section>
          )}

          <details className="card">
            <summary className="font-semibold cursor-pointer">Job description</summary>
            <pre className="whitespace-pre-wrap text-sm mt-3 font-sans">{job.description || "No description added."}</pre>
          </details>
        </div>

        {app && (
          <aside className="space-y-4">
            <div className="card space-y-3">
              <h2>Application</h2>
              <p>
                <span className="pill">{columnOf(app) === "followup" ? "Applied, follow up due" : STAGE_LABEL[app.stage]}</span>
                {app.stage === "closed" && app.close_outcome ? <span className="hint"> · {OUTCOME_LABEL[app.close_outcome]}</span> : null}
                {app.stage === "closed" && app.closed_reason ? <span className="hint"> · {app.closed_reason}</span> : null}
                {app.stage === "interviewing" && app.interview_round ? <span className="hint"> · {app.interview_round}</span> : null}
              </p>
              {app.stage === "applied" && (
                <form action={followedUpAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="application_id" value={app.id} />
                  <input type="hidden" name="back" value={back} />
                  <button className="btn text-sm">Mark followed up</button>
                  {app.followed_up_at && <span className="hint">Last followed up {new Date(app.followed_up_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>}
                </form>
              )}
              {app.stage === "interviewing" && (
                <form action={roundAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="application_id" value={app.id} />
                  <input type="hidden" name="back" value={back} />
                  <div className="flex-1 min-w-40">
                    <label htmlFor="round" className="label">Interview round</label>
                    <input id="round" name="round" maxLength={40} defaultValue={app.interview_round ?? ""} className="input" placeholder="e.g. Round 2: CEO" />
                  </div>
                  <button className="btn text-sm">Save round</button>
                </form>
              )}
              {app.applied_provenance === "candidate_confirmed" && <p className="hint">You confirmed you submitted this application.</p>}
              {app.applied_provenance === "manual_move" && <p className="hint">Moved to Applied by hand.</p>}
              {needsConfirmation(app) && !bannerDue(app) && <ConfirmSubmitted applicationId={app.id} back={back} />}
              <StageForm applicationId={app.id} stage={app.stage} back={back} />
              <OpenEmployerSite applicationId={app.id} defaultUrl={app.employer_url ?? job.source_url ?? ""} />
            </div>
            <form action={nextActionAction} className="card space-y-2">
              <input type="hidden" name="application_id" value={app.id} />
              <input type="hidden" name="back" value={back} />
              <label htmlFor="next_action" className="label">Next action</label>
              <input id="next_action" name="next_action" defaultValue={app.next_action ?? ""} className="input" placeholder="Follow up with recruiter" />
              <label htmlFor="next_action_due" className="label">Due date</label>
              <input id="next_action_due" name="next_action_due" type="date" defaultValue={app.next_action_due ?? ""} className="input" />
              <button className="btn">Save</button>
            </form>
            <PeopleCard jobId={id} people={people} options={options} back={back} />
            <section className="card space-y-3" aria-labelledby="job-tasks-h">
              <h2 id="job-tasks-h">Tasks</h2>
              {tasks.length > 0 && <GroupedTasks tasks={tasks} back={back} showLinks={false} />}
              <AddTaskForm back={back} jobId={id} idPrefix="job-task" />
              <Link href="/tasks" className="link text-sm">All tasks</Link>
            </section>
            <form action={addNoteAction} className="card space-y-2">
              <input type="hidden" name="application_id" value={app.id} />
              <input type="hidden" name="back" value={back} />
              <label htmlFor="body" className="label">Add a note</label>
              <textarea id="body" name="body" required className="textarea" style={{ minHeight: "4rem" }} />
              <button className="btn">Add note</button>
            </form>
            <div className="card space-y-2">
              <h2>History</h2>
              <ul className="text-sm space-y-2">
                {timeline.events.rows.map((e) => (
                  <li key={e.id}>
                    <span className="hint">{when(e.created_at)}</span><br />
                    {EVENT_LABEL[e.kind] ?? e.kind}{e.to_stage && e.kind === "stage_changed" ? ` to ${STAGE_LABEL[e.to_stage as keyof typeof STAGE_LABEL]}` : ""}{historyDetail(e.detail)}
                  </li>
                ))}
              </ul>
              <Pager path={back} param="ev" older={timeline.events.older} newer={timeline.events.newer} current={sp} label="History" />
            </div>
            {(timeline.notes.rows.length > 0 || timeline.notes.newer) && (
              <div className="card space-y-2">
                <h2>Notes</h2>
                <ul className="text-sm space-y-2">
                  {timeline.notes.rows.map((n) => (
                    <li key={n.id}><span className="hint">{when(n.created_at)}</span><br /><span className="whitespace-pre-wrap">{n.body}</span></li>
                  ))}
                </ul>
                <Pager path={back} param="notes" older={timeline.notes.older} newer={timeline.notes.newer} current={sp} label="Notes" />
              </div>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
