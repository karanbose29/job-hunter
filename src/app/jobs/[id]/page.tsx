import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmBanner, ConfirmSubmitted } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { DocumentCard } from "@/components/DocumentCard";
import { HandoffPanel } from "@/components/HandoffPanel";
import { OpenEmployerSite } from "@/components/OpenEmployerSite";
import { Pager } from "@/components/Pager";
import { StageForm } from "@/components/StageForm";
import { requireUser } from "@/lib/auth";
import { bannerDue, columnOf, getJobWithApplication, listTimeline, needsConfirmation } from "@/lib/services/applications";
import { MessageDrafts } from "@/components/MessageDrafts";
import { ReferralBadge } from "@/components/contacts/ReferralBadge";
import { PeopleCard } from "@/components/People";
import { AddTaskForm, GroupedTasks } from "@/components/Tasks";
import { contactOptions, listPeople, openTasks } from "@/lib/services/crm";
import { listDrafts } from "@/lib/services/prep";
import { cvForDocument, latestAssessment, listDocuments } from "@/lib/services/documents";
import { ASKING, contactsAt } from "@/lib/services/referrals";
import { getApprovedProfile } from "@/lib/services/profile";
import { OUTCOME_LABEL, STAGE_LABEL } from "@/lib/services/types";
import { ASSESSMENT_METHOD, fitScore } from "@/lib/fit/assess";
import { addNoteAction, followedUpAction, nextActionAction, roundAction } from "@/app/track/actions";
import { addDescriptionAction, assessAction } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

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
  const [profile, assessment, docs, timeline, known] = await Promise.all([
    getApprovedProfile(ctx), latestAssessment(ctx, id), listDocuments(ctx, id, sp.docs, sp.docs_dir),
    app ? listTimeline(ctx, app.id, { events: sp.ev, eventsDir: sp.ev_dir, notes: sp.notes, notesDir: sp.notes_dir }) : Promise.resolve({ events: empty, notes: empty }),
    contactsAt(ctx, [job.company]),
  ]);
  const [drafts, people, options, tasks] = app
    ? await Promise.all([listDrafts(ctx, id), listPeople(ctx, app.id), contactOptions(ctx, job.company), openTasks(ctx, { applicationId: app.id })])
    : [null, [], [], []];
  // For each approved CV wording on this page, how many accepted lines could not be placed in the complete CV.
  const unplacedBy = new Map(await Promise.all(docs.rows.filter((d) => d.kind === "cv_wording" && d.status === "approved")
    .map(async (d) => [d.id, (await cvForDocument(ctx, d).catch(() => null))?.cv.unplaced.length ?? 0] as const)));
  const back = `/jobs/${id}`;
  const outdated = assessment && profile && assessment.profile_version_id !== profile.id;
  const oldMethod = assessment && assessment.result.method !== ASSESSMENT_METHOD;
  const score = assessment ? fitScore(assessment.result) : null;
  // Jobs sent from a page with nothing selected arrive with no description, or only a line or two.
  const noDescription = (job.description ?? "").trim().length < 200;

  return (
    <section className="space-y-6">
      <div>
        <Link href="/track" className="hint hover:underline">← Track</Link>
        <div className="flex items-start gap-3">
          <h1 className="mr-auto">{job.title}</h1>
          <Link href={`/jobs/${id}/edit`} className="btn">Edit or delete</Link>
        </div>
        <p className="text-muted">{job.company}{job.location ? ` · ${job.location}` : ""}{job.compensation ? ` · ${job.compensation}` : ""}</p>
        <ReferralBadge company={job.company} known={known} onGraph={!!app && ASKING.includes(app.stage)} />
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
            {profile && noDescription && (
              <div className="space-y-2" data-testid="no-description">
                <p className="m-0 text-sm">This job was saved without its description, so there is nothing to check yet.</p>
                <details>
                  <summary className="link cursor-pointer text-sm">Paste the job description</summary>
                  <form action={addDescriptionAction} className="space-y-2 pt-2">
                    <input type="hidden" name="job_id" value={id} />
                    <label htmlFor="add-description" className="sr-only">Job description</label>
                    <textarea id="add-description" name="description" required maxLength={30000} className="textarea" style={{ minHeight: "10rem" }} placeholder="Copy the description from the job's page and paste it here." />
                    <SubmitButton className="btn btn-primary">Save and check fit</SubmitButton>
                  </form>
                </details>
              </div>
            )}
            {outdated && <p className="notice notice-warn">This check used an older version of your profile. Run it again.</p>}
            {!outdated && oldMethod && <p className="notice notice-warn">This check was made with an earlier, less careful version of the fit check. Run it again.</p>}
            {assessment && (
              <div className="space-y-3 text-sm">
                {score ? (
                  <p className="m-0" data-testid="fit-score">
                    <span className={`text-2xl font-semibold ${score.percent >= 70 ? "text-ok" : score.percent >= 40 ? "" : "text-warn"}`}>{score.percent}%</span>
                    {" "}<span className="font-semibold">{score.label}</span>
                    <span className="hint"> · {score.matched} of {score.checked} requirements shown in your profile</span>
                  </p>
                ) : <p className="m-0 font-semibold">No requirements could be checked.</p>}
                {assessment.result.stretch.is_stretch && <p className="notice notice-warn">{assessment.result.stretch.note}</p>}
                <p className="hint">Compares the wording of this description with your approved facts. It is not a prediction of whether you will be hired.</p>
                <details className="space-y-3">
                <summary className="link cursor-pointer">See strengths and gaps</summary>
                <div className="pt-2">
                  <h3 className="font-semibold text-ok">Strengths with evidence ({assessment.result.strengths.length})</h3>
                  <ul className="list-disc pl-5 space-y-1">
                    {assessment.result.strengths.map((s, i) => (
                      <li key={i}>{s.requirement}<br /><span className="hint">Evidence: {s.evidence.map((e) => e.text).join(" | ")}</span></li>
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
                </details>
              </div>
            )}
          </section>

          {profile && (
            <section className="card space-y-3" aria-labelledby="prep">
              <h2 id="prep">Prepare with your own AI app</h2>
              <HandoffPanel jobId={id} company={job.company} facts={profile.data.facts.map((f) => ({ id: f.id, kind: f.kind, text: f.text }))} hasName={!!profile.data.full_name} />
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
