import type { Board, BoardCard } from "@/lib/services/applications";
import type { Task } from "@/lib/services/crm";

/** One thing for the candidate to do, with the page to do it on. */
export type NextStep = { id: string; what: string; about: string; action: string; href: string; overdue?: boolean };

const jobOf = (c: BoardCard) => `${c.job.title}, ${c.job.company}`;

/**
 * What to do next, most pressing first: anything the candidate dated for today or earlier (oldest
 * first), drafts to check, approved applications to send, then follow-ups. `today` is YYYY-MM-DD.
 */
export function nextSteps(columns: Board["columns"], tasks: Task[], today: string): NextStep[] {
  const cards = (column: string) => columns.find((c) => c.column === column)?.cards ?? [];
  const due = (on: string | null): on is string => !!on && on <= today;
  const dated = [
    ...tasks.filter((t) => due(t.due_on)).map((t) => ({ on: t.due_on!, step: {
      id: `task-${t.id}`, what: t.title, about: t.job ? `${t.job.title}, ${t.job.company}` : t.contact?.name ?? "Task", action: "Open tasks", href: "/tasks", overdue: t.due_on! < today,
    } })),
    ...columns.flatMap((c) => c.cards).filter((c) => c.next_action && due(c.next_action_due)).map((c) => ({ on: c.next_action_due!, step: {
      id: `action-${c.id}`, what: c.next_action!, about: jobOf(c), action: "Open job", href: `/jobs/${c.job.id}`, overdue: c.next_action_due! < today,
    } })),
  ].sort((a, b) => a.on.localeCompare(b.on));
  const count = (c: BoardCard, status: string) => (c.job.document_versions ?? []).filter((d) => d.status === status).length;
  const review = (c: BoardCard) => `/hunt?view=ready&job=${c.job.id}`;
  const ready = cards("preparing");
  return [
    ...dated.map((d) => d.step),
    ...ready.filter((c) => count(c, "draft") > 0).map((c) => ({
      id: `review-${c.id}`, what: `Check ${count(c, "draft") === 1 ? "1 draft" : `${count(c, "draft")} drafts`}`, about: jobOf(c), action: "Review", href: review(c),
    })),
    // Someone asked whether they submitted it is answering that already.
    ...ready.filter((c) => count(c, "draft") === 0 && count(c, "approved") > 0 && !c.awaiting_confirmation).map((c) => ({
      id: `apply-${c.id}`, what: "Apply on the employer's site", about: jobOf(c), action: "Open", href: review(c),
    })),
    ...cards("followup").map((c) => ({ id: `follow-${c.id}`, what: "Follow up on your application", about: jobOf(c), action: "Open job", href: `/jobs/${c.job.id}` })),
  ];
}
