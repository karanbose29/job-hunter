import { describe, expect, it } from "vitest";
import { nextSteps } from "@/lib/next-steps";
import type { Board, BoardCard, Column } from "@/lib/services/applications";
import type { Task } from "@/lib/services/crm";

const TODAY = "2026-12-15";
const card = (id: string, over: Partial<BoardCard> = {}, docs: string[] = []) => ({
  id, next_action: null, next_action_due: null, awaiting_confirmation: false, ...over,
  job: { id: `job-${id}`, title: `Role ${id}`, company: "Acme", location: null, document_versions: docs.map((status) => ({ status })) },
}) as BoardCard;
const board = (cards: Partial<Record<Column, BoardCard[]>>): Board["columns"] =>
  Object.entries(cards).map(([column, c]) => ({ column: column as Column, cards: c!, total: c!.length }));
const task = (id: string, due_on: string | null, job = false) => ({ id, title: `Task ${id}`, due_on, done_at: null, job: job ? { id: "j", title: "PM", company: "Kite" } : null, contact: null }) as Task;

describe("what to do next", () => {
  it("puts dated things first, oldest first, then drafts, applications to send and follow-ups", () => {
    const steps = nextSteps(board({
      saved: [card("a", { next_action: "Ask about pay", next_action_due: "2026-12-14" })],
      preparing: [card("b", {}, ["draft", "draft", "superseded"]), card("c", {}, ["approved"]), card("d")],
      followup: [card("e")],
    }), [task("1", TODAY, true), task("2", "2026-12-01"), task("3", "2026-12-16"), task("4", null)], TODAY);
    expect(steps.map((s) => [s.what, s.about, s.href, !!s.overdue])).toEqual([
      ["Task 2", "Task", "/tasks", true],
      ["Ask about pay", "Role a, Acme", "/jobs/job-a", true],
      ["Task 1", "PM, Kite", "/tasks", false],
      ["Check 2 drafts", "Role b, Acme", "/hunt?view=ready&job=job-b", false],
      ["Apply on the employer's site", "Role c, Acme", "/hunt?view=ready&job=job-c", false],
      ["Follow up on your application", "Role e, Acme", "/jobs/job-e", false],
    ]);
  });
  it("does not ask someone to apply while asking whether they did, and is empty with nothing to do", () => {
    expect(nextSteps(board({ preparing: [card("a", { awaiting_confirmation: true }, ["approved"])] }), [], TODAY)).toEqual([]);
    expect(nextSteps([], [], TODAY)).toEqual([]);
  });
});
