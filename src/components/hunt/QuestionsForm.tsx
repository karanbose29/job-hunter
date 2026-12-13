"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { checkQuestionsAction } from "@/app/hunt/actions";
import { FailureNotice } from "./FailureNotice";
import { prepareJob, type Failure } from "./prepare";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Paste an employer's screening questions. Ones already answered are matched from memory; a run is used only if some are new. */
export function QuestionsForm({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const questions = text.split("\n").map((q) => q.trim().slice(0, 300)).filter(Boolean).slice(0, 20);
    if (!questions.length) return;
    setBusy(true);
    setDone("");
    setFailure(null);
    const check = await checkQuestionsAction(questions).catch(() => null);
    if (!check?.ok) setFailure({ status: check?.status ?? 0, message: check?.error ?? "Something went wrong. Please try again." });
    else if (check.value.fresh.length === 0) setDone("You already have answers to all of these above. No run was used.");
    else {
      const r = await prepareJob(jobId, questions);
      if (!r.ok) setFailure(r);
      else if (r.value.status === "handoff") setDone("Your AI key is not connected any more, so nothing was drafted. Add the answers on Saved answers.");
      else {
        const a = r.value.answers;
        setDone(`${count(a.drafted, "answer")} drafted for you to check${a.reused + a.pending ? `, ${a.reused + a.pending} already in memory` : ""}${a.notSaved ? `, ${a.notSaved} could not be drafted` : ""}.`);
        setText("");
        router.refresh();
      }
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-2 mt-2">
      <label htmlFor="questions" className="label">Questions on the employer&apos;s form, one per line</label>
      <textarea id="questions" value={text} onChange={(e) => setText(e.target.value)} className="textarea" style={{ minHeight: "5rem" }} />
      <p className="hint">New questions use one run, which also drafts the CV wording and cover note again. Questions you have answered before are not drafted again.</p>
      <button className="btn" disabled={busy || !text.trim()}>{busy ? "Drafting…" : "Draft answers"}</button>
      <p role="status" className="text-sm">{done}</p>
      {failure && <FailureNotice failure={failure} />}
    </form>
  );
}
