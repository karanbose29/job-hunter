import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { shortDate, todayInIndia } from "@/lib/dates";
import { GROUP_LABEL, taskGroup, type Task, type TaskGroup } from "@/lib/services/crm";
import { addTaskAction, deleteTaskAction, finishTaskAction, updateTaskAction } from "@/app/contacts/actions";

/** Add a task, optionally tied to a job or a contact. */
export function AddTaskForm({ back, jobId, contactId, idPrefix = "task", main = false }: { back: string; jobId?: string; contactId?: string; idPrefix?: string; main?: boolean }) {
  return (
    <form action={addTaskAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="back" value={back} />
      {jobId && <input type="hidden" name="job_id" value={jobId} />}
      {contactId && <input type="hidden" name="contact_id" value={contactId} />}
      <div className="flex-1 min-w-48">
        <label htmlFor={`${idPrefix}-title`} className="label">New task</label>
        <input id={`${idPrefix}-title`} name="title" required maxLength={300} className="input w-full" placeholder="e.g. Ask Priya for a referral" />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-due`} className="label">Due <span className="hint">(optional)</span></label>
        <input id={`${idPrefix}-due`} name="due_on" type="date" className="input" />
      </div>
      <SubmitButton className={main ? "btn btn-primary" : "btn"}>Add task</SubmitButton>
    </form>
  );
}

/** One task: a Done button, what it is, when it is due, and what it is about. Edit and delete sit behind "Edit". */
export function TaskItem({ t, back, today = todayInIndia(), showLinks = true }: { t: Task; back: string; today?: string; showLinks?: boolean }) {
  const overdue = !t.done_at && !!t.due_on && t.due_on < today;
  return (
    <li className="py-2 border-t border-border first:border-t-0">
      <div className="flex items-start gap-3">
        <form action={finishTaskAction}>
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="id" value={t.id} />
          <input type="hidden" name="done" value={t.done_at ? "0" : "1"} />
          <SubmitButton className="btn text-sm">{t.done_at ? "Reopen" : "Done"}<span className="sr-only">: {t.title}</span></SubmitButton>
        </form>
        <div className="flex-1 min-w-0">
          <p className={t.done_at ? "line-through hint" : ""}>{t.title}</p>
          <p className="hint text-sm">
            {t.done_at ? `Done ${shortDate(t.done_at.slice(0, 10), today)}` : t.due_on ? <span className={overdue ? "text-bad" : ""}>{overdue ? "Overdue since" : "Due"} {shortDate(t.due_on, today)}</span> : "No date"}
            {showLinks && t.job && <> · <Link href={`/jobs/${t.job.id}`} className="link">{t.job.title}, {t.job.company}</Link></>}
            {showLinks && t.contact && <> · <Link href={`/contacts/${t.contact.id}`} className="link">{t.contact.name}</Link></>}
          </p>
          {!t.done_at && (
            <details className="mt-1">
              <summary className="cursor-pointer hint text-sm">Edit<span className="sr-only"> {t.title}</span></summary>
              <form action={updateTaskAction} className="flex flex-wrap items-end gap-2 mt-2">
                <input type="hidden" name="back" value={back} />
                <input type="hidden" name="id" value={t.id} />
                <label className="flex-1 min-w-40"><span className="label">Task</span><input name="title" defaultValue={t.title} required maxLength={300} className="input w-full" /></label>
                <label><span className="label">Due</span><input name="due_on" type="date" defaultValue={t.due_on ?? ""} className="input" /></label>
                <SubmitButton className="btn text-sm">Save</SubmitButton>
                <SubmitButton formAction={deleteTaskAction} className="btn btn-danger text-sm">Delete</SubmitButton>
              </form>
            </details>
          )}
        </div>
      </div>
    </li>
  );
}

const ORDER: TaskGroup[] = ["overdue", "today", "week", "later", "undated"];

/** Open tasks grouped by when they are due. */
export function GroupedTasks({ tasks, back, showLinks = true }: { tasks: Task[]; back: string; showLinks?: boolean }) {
  const today = todayInIndia();
  const groups = new Map<TaskGroup, Task[]>();
  for (const t of tasks) {
    const g = taskGroup(t.due_on, today);
    groups.set(g, [...(groups.get(g) ?? []), t]);
  }
  return (
    <div className="space-y-4">
      {ORDER.filter((g) => groups.has(g)).map((g) => (
        <section key={g} aria-labelledby={`g-${g}`}>
          <h3 id={`g-${g}`} className={`text-sm font-semibold ${g === "overdue" ? "text-bad" : ""}`}>{GROUP_LABEL[g]} <span className="hint font-normal">({groups.get(g)!.length})</span></h3>
          <ul>{groups.get(g)!.map((t) => <TaskItem key={t.id} t={t} back={back} today={today} showLinks={showLinks} />)}</ul>
        </section>
      ))}
    </div>
  );
}
