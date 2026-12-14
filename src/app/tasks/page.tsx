import Link from "next/link";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { AddTaskForm, GroupedTasks, TaskItem } from "@/components/Tasks";
import { requireUser } from "@/lib/auth";
import { doneTasks, openTasks } from "@/lib/services/crm";

export const metadata = { title: "Tasks · Job Hunter" };

export default async function TasksPage({ searchParams }: PageProps<"/tasks">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const showDone = sp.show === "done";
  const [open, done] = await Promise.all([openTasks(ctx), showDone ? doneTasks(ctx, sp.done as string | undefined, sp.done_dir as string | undefined) : null]);
  const back = showDone ? "/tasks?show=done" : "/tasks";
  return (
    <section className="track-page">
      <div className="mb-4">
        <Link href="/track" className="hint hover:underline">← Track</Link>
        <h1>Tasks</h1>
      </div>
      <div className="max-w-4xl space-y-6">
        <p className="hint">Follow-ups and reminders for your search. They show here and on each job or contact they belong to. Job Hunter doesn&apos;t send reminders yet.</p>
      <Flash ok={sp.ok} err={sp.err} />
      <div className="card"><AddTaskForm back={back} main /></div>
      {open.length === 0 ? <p className="hint">No open tasks.</p> : <GroupedTasks tasks={open} back={back} />}
      <section aria-labelledby="done-h" className="space-y-2">
        <h2 id="done-h">Finished</h2>
        {!done ? (
          <a href="/tasks?show=done" className="link text-sm">Show finished tasks</a>
        ) : done.rows.length === 0 ? (
          <p className="hint text-sm">Nothing finished yet.</p>
        ) : (
          <>
            <ul>{done.rows.map((t) => <TaskItem key={t.id} t={t} back={back} />)}</ul>
            <Pager path="/tasks" param="done" older={done.older} newer={done.newer} current={sp} label="Finished tasks" />
          </>
        )}
      </section>
      </div>
    </section>
  );
}
