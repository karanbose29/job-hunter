import { CopyButton } from "@/components/CopyButton";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { gapsIn } from "@/lib/prep/drafts";
import { listAnswers, type SavedAnswer } from "@/lib/services/prep";
import { deleteAnswerAction, saveAnswerAction, starterAnswersAction } from "./actions";

export const metadata = { title: "Saved answers · Job Hunter" };

export default async function AnswersPage({ searchParams }: PageProps<"/answers">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const answers = await listAnswers({ supabase, userId: user.id });
  return (
    <section className="space-y-6">
      <div>
        <h1>Saved answers</h1>
        <p className="hint">Answers to questions application forms often ask, kept here to copy. They are your words: Job Hunter only starts them from your approved profile.</p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      <form action={starterAnswersAction}>
        <SubmitButton>Add common questions</SubmitButton>
      </form>
      {answers.length > 0 && (
        <ul className="space-y-3">
          {answers.map((a) => <AnswerCard key={a.id} a={a} />)}
        </ul>
      )}
      <section aria-labelledby="new-answer" className="card space-y-3">
        <h2 id="new-answer">Add a question</h2>
        <form action={saveAnswerAction} className="space-y-3">
          <div><label htmlFor="new-q" className="label">Question</label><input id="new-q" name="question" required maxLength={300} className="input w-full" /></div>
          <div><label htmlFor="new-a" className="label">Answer</label><textarea id="new-a" name="answer" maxLength={4000} rows={4} className="textarea w-full" /></div>
          <SubmitButton className="btn btn-primary">Add</SubmitButton>
        </form>
      </section>
    </section>
  );
}

function AnswerCard({ a }: { a: SavedAnswer }) {
  const gaps = gapsIn(a.answer);
  return (
    <li className="card space-y-2">
      <form action={saveAnswerAction} className="space-y-2">
        <input type="hidden" name="id" value={a.id} />
        <label className="block">
          <span className="sr-only">Question</span>
          <input name="question" defaultValue={a.question} required maxLength={300} className="input w-full font-medium" />
        </label>
        <label className="block">
          <span className="sr-only">Answer to {a.question}</span>
          <textarea name="answer" defaultValue={a.answer} maxLength={4000} rows={Math.min(10, Math.max(3, Math.ceil(a.answer.length / 90)))} className="textarea w-full" />
        </label>
        {a.confidence === "inferred" && (
          <p className="text-sm notice notice-warn">Drafted by the Hunt Agent. Check it is true for you, edit it if needed, then save to make it yours.</p>
        )}
        {gaps.length > 0 && <p className="text-sm notice notice-warn">Fill in before using: {gaps.join(", ")}</p>}
        {a.fact_ids.length > 0 && <p className="hint text-xs">Started from {a.fact_ids.length === 1 ? "a line" : `${a.fact_ids.length} lines`} in your profile.</p>}
        <div className="flex flex-wrap gap-2">
          <SubmitButton>{a.confidence === "inferred" ? "Confirm and save" : "Save"}</SubmitButton>
          <CopyButton text={a.answer} label="Copy answer" />
          <SubmitButton formAction={deleteAnswerAction} className="btn btn-danger">Delete</SubmitButton>
        </div>
      </form>
    </li>
  );
}
