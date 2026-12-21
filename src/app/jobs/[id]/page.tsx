import Link from "next/link";
import { isUnnamed } from "@/lib/unnamed";
import { notFound } from "next/navigation";
import { ConfirmBanner, ConfirmSubmitted } from "@/components/ConfirmBanner";
import { Flash } from "@/components/Flash";
import { DocumentCard } from "@/components/DocumentCard";
import { HandoffPanel } from "@/components/HandoffPanel";
import { OpenEmployerSite } from "@/components/OpenEmployerSite";
import { Pager } from "@/components/Pager";
import { StageForm } from "@/components/StageForm";
import { requireUser } from "@/lib/auth";
import {
  bannerDue, columnOf, FOLLOW_UP_STATUS_LABEL, followUpStatus, getJobWithApplication, listFollowUpDates, listTimeline, needsConfirmation,
} from "@/lib/services/applications";
import { MessageDrafts } from "@/components/MessageDrafts";
import { ReferralBadge } from "@/components/contacts/ReferralBadge";
import { PeopleCard } from "@/components/People";
import { AddTaskForm, GroupedTasks } from "@/components/Tasks";
import { ROLE_LABEL, contactOptions, listPeople, openTasks } from "@/lib/services/crm";
import { addDays, indiaLocalInput, shortDate, todayInIndia } from "@/lib/dates";
import { watchedCompany } from "@/lib/services/assistant";
import { unwatchCompanyAction, watchCompanyAction } from "@/app/dashboard/actions";
import { listDrafts } from "@/lib/services/prep";
import { cvForDocument, latestAssessment, listDocuments } from "@/lib/services/documents";
import { ASKING, contactsAt } from "@/lib/services/referrals";
import { getApprovedProfile } from "@/lib/services/profile";
import { OUTCOME_LABEL, STAGE_LABEL } from "@/lib/services/types";
import { ASSESSMENT_METHOD } from "@/lib/fit/assess";
import { fitOutcome } from "@/lib/fit/score";
import { FitDetails, fitTone } from "@/components/FitDetails";
import { addNoteAction, followedUpAction, followUpDateAction, nextActionAction, roundAction } from "@/app/track/actions";
import { addDescriptionAction, assessAction } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

const EVENT_LABEL: Record<string, string> = {
  created: "Saved to board", stage_changed: "Moved", employer_site_opened: "Opened employer site",
  submission_confirmed: "You confirmed you submitted", did_not_apply: "You said you didn't apply",
  still_working: "You said you were still working on it", next_action_set: "Next action updated",
  job_edited: "Job details edited", submission_retracted: "Moved back, so the earlier submission record was cleared", document_marked_used: "You marked a document as used",
  document_unmarked: "You unmarked a document as used", followed_up: "You followed up", round_changed: "Interview round updated", interview_time_changed: "Interview time updated",
  follow_up_date_set: "You set the follow-up date",
};
const historyDetail = (d: { reason?: string; outcome?: string; round?: string; due?: string } | null) => {
  if (d?.due) return ` (${shortDate(d.due)})`;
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
  const [profile, assessment, docs, timeline, known, watched] = await Promise.all([
    getApprovedProfile(ctx), latestAssessment(ctx, id), listDocuments(ctx, id, sp.docs, sp.docs_dir),
    app ? listTimeline(ctx, app.id, { events: sp.ev, eventsDir: sp.ev_dir, notes: sp.notes, notesDir: sp.notes_dir }) : Promise.resolve({ events: empty, notes: empty }),
    contactsAt(ctx, [job.company]),
    // Only a convenience: if the watchlist cannot be read, the page shows without the button.
    watchedCompany(ctx, job.company).then((w) => ({ w }), () => null),
  ]);
  const [drafts, people, options, tasks, followUps] = app
    ? await Promise.all([listDrafts(ctx, id), listPeople(ctx, app.id), contactOptions(ctx, job.company), openTasks(ctx, { applicationId: app.id }),
      listFollowUpDates(ctx, [app.id]).then((m) => m.get(app.id) ?? [])])
    : [null, [], [], [], []];
  // For each approved CV wording on this page, how many accepted lines could not be placed in the complete CV.
  const unplacedBy = new Map(await Promise.all(docs.rows.filter((d) => d.kind === "cv_wording" && d.status === "approved")
    .map(async (d) => [d.id, (await cvForDocument(ctx, d).catch(() => null))?.cv.unplaced.length ?? 0] as const)));
  const base = `/jobs/${id}`;
  // Three tabs as plain links, so they work without script; each form returns to the tab it was on.
  const tab = sp.tab === "prepare" || (sp.tab === "activity" && app) ? sp.tab : "overview";
  const tabHref = (t: string) => (t === "overview" ? base : `${base}?tab=${t}`);
  const back = tabHref(tab);
  const outdated = assessment && profile && assessment.profile_version_id !== profile.id;
  const oldMethod = assessment && assessment.result.method !== ASSESSMENT_METHOD;
  // The same headline and gate as Jobs and Hunt (src/lib/fit/score.ts), on this job's description.
  const fit = assessment ? fitOutcome(assessment.result, job.description ?? "", profile?.data ?? { skills: [] }) : null;
  const score = fit && fit.percentage !== null ? { percent: fit.percentage, label: fit.bucket!, matched: fit.matched, checked: fit.checked } : null;
  // Jobs sent from a page with nothing selected arrive with no description, or only a line or two.
  const noDescription = (job.description ?? "").trim().length < 200;
  const employerUrl = app ? app.employer_url ?? job.source_url ?? "" : "";
  const stageText = app ? (columnOf(app) === "followup" ? "Applied, follow up due" : STAGE_LABEL[app.stage]) : null;
  const today = todayInIndia();
  const nextTask = tasks[0];

  // The one next step for this stage. Later stages have none: the Activity tab holds what they need.
  let nextStep: React.ReactNode = null;
  if (app?.stage === "saved") nextStep = <Link href={tabHref("prepare")} className="btn btn-primary">Prepare application</Link>;
  else if (app?.stage === "preparing") {
    nextStep = employerUrl
      ? <OpenEmployerSite applicationId={app.id} defaultUrl={employerUrl} buttonOnly />
      : <Link href={`${tabHref("activity")}#apply`} className="btn btn-primary">Add the application link</Link>;
  } else if (app?.stage === "applied") {
    nextStep = (
      <form action={followedUpAction}>
        <input type="hidden" name="application_id" value={app.id} />
        <input type="hidden" name="back" value={back} />
        <button className="btn btn-primary">Mark followed up</button>
      </form>
    );
  }

  const fitCard = (
    <section className="card space-y-3" aria-labelledby="fit">
      <div className="flex items-center gap-3">
        <h2 id="fit" className="mr-auto">Fit check</h2>
        {profile && (
          <form action={assessAction}>
            <input type="hidden" name="job_id" value={id} />
            <button className="btn text-sm">{assessment ? "Check again" : "Check fit"}</button>
          </form>
        )}
      </div>
      {!profile && <p className="hint">Approve your <Link href="/profile" className="link">profile</Link> first.</p>}
      {profile && !assessment && !noDescription && <p className="hint">See which requirements your approved profile already shows.</p>}
      {outdated && <p className="notice notice-warn">This check used an older version of your profile. Run it again.</p>}
      {!outdated && oldMethod && <p className="notice notice-warn">This check was made with an earlier, less careful version of the fit check. Run it again.</p>}
      {assessment && (
        <div className="space-y-3 text-sm">
          {score ? (
            <p className="m-0" data-testid="fit-score">
              <span className={`text-2xl font-semibold ${fitTone(score.percent)}`}>{score.percent}%</span>
              {" "}<span className="font-semibold">{score.label}</span>
            </p>
          ) : <p className="m-0" data-testid="fit-open"><span className="font-semibold">Open to check.</span> <span className="text-secondary">Too little of this description could be read to score it. Paste the full description to get a score.</span></p>}
          {score && <p className="m-0 text-secondary">{score.matched} of {score.checked} requirements shown in your profile.</p>}
          {assessment.result.stretch.is_stretch && <p className="notice notice-warn">{assessment.result.stretch.note}</p>}
          <FitDetails result={assessment.result} />
          <p className="hint">Compares the wording of this description with your approved facts. It is not a prediction of whether you will be hired.</p>
        </div>
      )}
    </section>
  );

  return (
    <section className="space-y-5">
      <div className="space-y-3">
        <Link href="/track" className="hint hover:underline">← Track</Link>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="text-2xl sm:text-3xl leading-tight">{job.title}</h1>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-secondary">
              <span className="font-semibold text-foreground">{job.company}</span>
              {job.location && <span>{job.location}</span>}
              {job.compensation && <span>{job.compensation}</span>}
              {job.source_url && /^https?:\/\//.test(job.source_url) && <a href={job.source_url} target="_blank" rel="noopener noreferrer" className="link">Original posting<span className="sr-only"> (opens in a new tab)</span></a>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {stageText && (
              <span className="pill">{stageText}{app?.stage === "interviewing" && app.interview_round ? ` · ${app.interview_round}` : ""}{app?.stage === "closed" && app.close_outcome ? ` · ${OUTCOME_LABEL[app.close_outcome]}` : ""}</span>
            )}
            {nextStep}
            {watched && !isUnnamed(job.company) && (
              <form action={watched.w ? unwatchCompanyAction : watchCompanyAction}>
                <input type="hidden" name="back" value={back} />
                {watched.w ? <input type="hidden" name="id" value={watched.w.id} /> : <input type="hidden" name="company" value={job.company} />}
                <SubmitButton className="btn">{watched.w ? "Stop watching company" : "Watch company"}<span className="sr-only">: {job.company}</span></SubmitButton>
              </form>
            )}
            <Link href={`/jobs/${id}/edit`} className="btn">Edit or delete</Link>
          </div>
        </div>
        {isUnnamed(job.company) && (
          <p className="notice notice-warn" role="status" data-testid="unnamed">
            Saved from a link only. <Link href={`/jobs/${id}/edit`} className="link">Add the title and company</Link>, and paste the description to check your fit.
          </p>
        )}
        <ReferralBadge company={job.company} known={known} onGraph={!!app && ASKING.includes(app.stage)} />
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {app && bannerDue(app) && <ConfirmBanner cards={[{ ...app, job: { id: job.id, title: job.title, company: job.company, location: job.location } }]} back={back} />}

      <div className="summary-strip" aria-label="Summary" role="group">
        <Link href={tabHref("overview") + "#fit"} className="summary-strip-cell">
          <span className="hint block">Fit check</span>
          {score ? (
            <span className="font-semibold"><span className={fitTone(score.percent)}>{score.percent}%</span> {score.label}</span>
          ) : <span className="font-semibold">{assessment ? "Nothing to check" : "Not checked yet"}</span>}
        </Link>
        {app ? (
          <Link href={tabHref("activity")} className="summary-strip-cell">
            <span className="hint block">Next action</span>
            {app.next_action ? (
              <span className="block font-semibold truncate">{app.next_action}{app.next_action_due && <span className="hint font-normal"> · {shortDate(app.next_action_due, today)}</span>}</span>
            ) : nextTask ? (
              <span className="block font-semibold truncate">{nextTask.title}{nextTask.due_on && <span className="hint font-normal"> · {shortDate(nextTask.due_on, today)}</span>}</span>
            ) : <span className="font-semibold">None set</span>}
          </Link>
        ) : <div><span className="hint block">Next action</span><span className="font-semibold">Not on your board</span></div>}
        {app ? (
          <Link href={tabHref("activity")} className="summary-strip-cell">
            <span className="hint block">People</span>
            <span className="block font-semibold truncate">{people.length === 0 ? "No one added yet" : people.length === 1 ? `${people[0].contact.name}, ${ROLE_LABEL[people[0].role]}` : `${people.length} people`}</span>
          </Link>
        ) : <div><span className="hint block">People</span><span className="font-semibold">None</span></div>}
      </div>

      <nav className="tabs" aria-label="Job sections">
        <Link href={tabHref("overview")} aria-current={tab === "overview" ? "page" : undefined}>Overview</Link>
        <Link href={tabHref("prepare")} aria-current={tab === "prepare" ? "page" : undefined}>Prepare{docs.rows.length > 0 ? ` · ${docs.rows.length}` : ""}</Link>
        {app && <Link href={tabHref("activity")} aria-current={tab === "activity" ? "page" : undefined}>Activity{tasks.length > 0 ? ` · ${tasks.length}` : ""}</Link>}
      </nav>

      {tab === "overview" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_20rem] items-start">
          <div className="lg:order-2">{fitCard}</div>
          <div className="lg:order-1 space-y-3">
            <h2>Job description</h2>
            {profile && noDescription && (
              <div className="card space-y-2" data-testid="no-description">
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
            {(job.description ?? "").trim()
              ? <div className="whitespace-pre-wrap text-sm leading-relaxed max-w-[72ch]">{job.description}</div>
              : !profile && <p className="hint">No description added.</p>}
          </div>
        </div>
      )}

      {tab === "prepare" && (
        <div className="space-y-6 max-w-3xl">
          {profile ? (
            <section className="card space-y-3" aria-labelledby="prep">
              <h2 id="prep">Prepare with your own AI app</h2>
              <HandoffPanel jobId={id} company={job.company} facts={profile.data.facts.map((f) => ({ id: f.id, kind: f.kind, text: f.text }))} hasName={!!profile.data.full_name} back={back} foldFacts />
            </section>
          ) : <p className="card hint">Approve your <Link href="/profile" className="link">profile</Link> to prepare a cover note, CV wording and messages from your facts.</p>}

          {(docs.rows.length > 0 || docs.newer) && (
            <section className="space-y-3" aria-labelledby="docs">
              <h2 id="docs">Prepared documents</h2>
              {docs.rows.map((d) => <DocumentCard key={d.id} doc={d} jobId={id} currentJob={job} unplaced={unplacedBy.get(d.id)} back={back} />)}
              <Pager path={base} param="docs" older={docs.older} newer={docs.newer} current={sp} label="Documents" />
            </section>
          )}

          {drafts && <MessageDrafts jobId={id} drafts={drafts} approved={!!profile} back={back} open={typeof sp.draft === "string" ? sp.draft : undefined} recipients={people.filter((p) => p.contact.email).map((p) => ({ name: p.contact.name, email: p.contact.email }))} />}
        </div>
      )}

      {tab === "activity" && app && (
        <div className="grid gap-6 lg:grid-cols-[1fr_22rem] items-start">
          <div className="space-y-6">
            <section className="space-y-3" aria-labelledby="job-tasks-h">
              <div className="flex items-center gap-3">
                <h2 id="job-tasks-h" className="mr-auto">Tasks</h2>
                <Link href="/tasks" className="link text-sm">All tasks</Link>
              </div>
              {tasks.length > 0 ? <GroupedTasks tasks={tasks} back={back} showLinks={false} /> : <p className="hint">No open tasks for this job.</p>}
              <details>
                <summary className="cursor-pointer text-sm font-medium">Add a task</summary>
                <div className="mt-2"><AddTaskForm back={back} jobId={id} idPrefix="job-task" /></div>
              </details>
            </section>

            <section className="space-y-2" aria-labelledby="next-h">
              <h2 id="next-h">Next action</h2>
              <p className={app.next_action ? "" : "hint"}>{app.next_action ? <>{app.next_action}{app.next_action_due && <span className="hint"> · due {shortDate(app.next_action_due, today)}</span>}</> : "None set."}</p>
              <details>
                <summary className="cursor-pointer text-sm font-medium">{app.next_action ? "Change next action" : "Set a next action"}</summary>
                <form action={nextActionAction} className="flex flex-wrap items-end gap-2 mt-2">
                  <input type="hidden" name="application_id" value={app.id} />
                  <input type="hidden" name="back" value={back} />
                  <div className="flex-1 min-w-48">
                    <label htmlFor="next_action" className="label">Next action</label>
                    <input id="next_action" name="next_action" defaultValue={app.next_action ?? ""} className="input" placeholder="Follow up with recruiter" />
                  </div>
                  <div>
                    <label htmlFor="next_action_due" className="label">Due date</label>
                    <input id="next_action_due" name="next_action_due" type="date" defaultValue={app.next_action_due ?? ""} className="input" />
                  </div>
                  <button className="btn">Save</button>
                </form>
              </details>
            </section>

            <section className="space-y-3" aria-labelledby="notes-h">
              <h2 id="notes-h">Notes</h2>
              {timeline.notes.rows.length > 0 ? (
                <ul className="text-sm divide-y divide-border">
                  {timeline.notes.rows.map((n) => (
                    <li key={n.id} className="py-2"><span className="hint">{when(n.created_at)}</span><br /><span className="whitespace-pre-wrap">{n.body}</span></li>
                  ))}
                </ul>
              ) : <p className="hint">No notes yet.</p>}
              <Pager path={base} param="notes" older={timeline.notes.older} newer={timeline.notes.newer} current={sp} label="Notes" />
              <details>
                <summary className="cursor-pointer text-sm font-medium">Add a note</summary>
                <form action={addNoteAction} className="space-y-2 mt-2">
                  <input type="hidden" name="application_id" value={app.id} />
                  <input type="hidden" name="back" value={back} />
                  <label htmlFor="body" className="label">Note</label>
                  <textarea id="body" name="body" required className="textarea" style={{ minHeight: "4rem" }} />
                  <button className="btn">Add note</button>
                </form>
              </details>
            </section>

            <section className="space-y-2" aria-labelledby="history-h">
              <h2 id="history-h">History</h2>
              <ul className="text-sm divide-y divide-border">
                {timeline.events.rows.map((e) => (
                  <li key={e.id} className="py-2 flex flex-wrap gap-x-4">
                    <span className="hint w-40 shrink-0">{when(e.created_at)}</span>
                    <span>{EVENT_LABEL[e.kind] ?? e.kind}{e.to_stage && e.kind === "stage_changed" ? ` to ${STAGE_LABEL[e.to_stage as keyof typeof STAGE_LABEL]}` : ""}{historyDetail(e.detail)}</span>
                  </li>
                ))}
              </ul>
              <Pager path={base} param="ev" older={timeline.events.older} newer={timeline.events.newer} current={sp} label="History" />
            </section>
          </div>

          <aside className="space-y-4">
            <section className="card space-y-3" aria-labelledby="app-h">
              <h2 id="app-h">Application</h2>
              <p className="m-0">
                <span className="pill">{stageText}</span>
                {app.stage === "closed" && app.close_outcome ? <span className="hint"> · {OUTCOME_LABEL[app.close_outcome]}</span> : null}
                {app.stage === "closed" && app.closed_reason ? <span className="hint"> · {app.closed_reason}</span> : null}
              </p>
              {app.applied_provenance === "candidate_confirmed" && <p className="hint">You confirmed you submitted this application.</p>}
              {app.applied_provenance === "manual_move" && <p className="hint">Moved to Applied by hand.</p>}
              {app.followed_up_at && <p className="hint">Last followed up {new Date(app.followed_up_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</p>}
              {needsConfirmation(app) && !bannerDue(app) && <ConfirmSubmitted applicationId={app.id} back={back} />}
              {(app.stage === "applied" || followUps.length > 0) && (
                <section className="space-y-2" aria-labelledby="follow-up-h">
                  <h3 id="follow-up-h" className="text-sm font-semibold">Follow-up dates</h3>
                  {app.stage === "applied" && (
                    <form action={followUpDateAction} className="space-y-2">
                      <input type="hidden" name="application_id" value={app.id} />
                      <input type="hidden" name="back" value={back} />
                      <p className={`m-0 text-sm ${app.follow_up_due_on < today ? "text-bad" : ""}`}>
                        {app.follow_up_due_on < today ? `Was due ${shortDate(app.follow_up_due_on)}` : app.follow_up_due_on === today ? "Due today" : `Next: ${shortDate(app.follow_up_due_on)}`}
                        {app.follow_up_chosen_on ? " (your date)" : " (7 days after you applied or last followed up)"}
                      </p>
                      <p id="fu-quick" className="hint text-sm m-0">Change it to:</p>
                      <div className="flex flex-wrap gap-2" role="group" aria-labelledby="fu-quick">
                        {[{ d: 0, l: "Today" }, { d: 1, l: "Tomorrow" }, { d: 3, l: "In 3 days" }, { d: 7, l: "In a week" }].map((q) => (
                          <button key={q.d} name="quick" value={String(q.d)} className="btn text-sm">{q.l}<span className="sr-only">, {shortDate(addDays(today, q.d))}</span></button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-end gap-2">
                        <div>
                          <label htmlFor="fu-due" className="label">Or pick a date</label>
                          <input id="fu-due" name="due" type="date" min={today} max={addDays(today, 365)} className="input" />
                        </div>
                        <button className="btn text-sm">Save date</button>
                      </div>
                    </form>
                  )}
                  {followUps.length > 0 && (
                    <ul className="text-sm divide-y divide-border m-0 p-0 list-none" aria-label="All follow-up dates">
                      {followUps.map((d) => {
                        const st = followUpStatus(d, today);
                        return (
                          <li key={d.id} className="py-1.5 flex flex-wrap gap-x-2">
                            <span className="font-medium">{shortDate(d.due_on)}</span>
                            <span className={st === "missed" ? "text-bad" : "hint"}>{FOLLOW_UP_STATUS_LABEL[st]}{d.set_by === "you" ? ", your date" : ""}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}
              {app.stage === "interviewing" && (
                <form id="interview" action={roundAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="application_id" value={app.id} />
                  <input type="hidden" name="back" value={back} />
                  <div className="flex-1 min-w-40">
                    <label htmlFor="round" className="label">Interview round</label>
                    <input id="round" name="round" maxLength={40} defaultValue={app.interview_round ?? ""} className="input" placeholder="e.g. Round 2: CEO" />
                  </div>
                  <div className="flex-1 min-w-40">
                    <label htmlFor="interview_at" className="label">Date and time (India)</label>
                    <input id="interview_at" name="interview_at" type="datetime-local" defaultValue={app.interview_at ? indiaLocalInput(app.interview_at) : ""} className="input" aria-describedby="interview_at-hint" />
                  </div>
                  <p id="interview_at-hint" className="hint text-sm basis-full">For a reminder to prepare, and to send a thank-you note after.</p>
                  <button className="btn text-sm">Save interview</button>
                </form>
              )}
              <StageForm applicationId={app.id} stage={app.stage} back={back} />
              <div id="apply"><OpenEmployerSite applicationId={app.id} defaultUrl={employerUrl} label="Open employer site" main={false} /></div>
            </section>
            <PeopleCard jobId={id} people={people} options={options} back={back} />
          </aside>
        </div>
      )}
    </section>
  );
}
