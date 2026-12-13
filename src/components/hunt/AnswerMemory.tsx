"use client";
import { useState, useTransition } from "react";
import { confirmInferredAnswer } from "@/app/hunt/actions";
import { CopyButton } from "@/components/CopyButton";
import { gapsIn } from "@/lib/prep/drafts";
import type { SavedAnswer } from "@/lib/services/prep";

/**
 * The candidate's saved answers to screening questions. One the Hunt Agent drafted is marked
 * "AI Inferred" and can be copied only after the candidate confirms it; then it is theirs for
 * every later application.
 */
export function AnswerMemory({ answers }: { answers: SavedAnswer[] }) {
  // Keep the order the page opened with, so an answer does not jump away when it is confirmed.
  const [order, setOrder] = useState(() => answers.map((a) => a.id));
  const unseen = answers.filter((a) => !order.includes(a.id)).map((a) => a.id);
  if (unseen.length) setOrder([...unseen, ...order]);
  const byId = new Map(answers.map((a) => [a.id, a]));
  return (
    <ul className="divide-y divide-[var(--line)]">
      {[...unseen, ...order].map((id) => byId.get(id)).filter((a) => a !== undefined).map((a) => <Answer key={a.id} a={a} />)}
    </ul>
  );
}

function Answer({ a }: { a: SavedAnswer }) {
  const [saved, setSaved] = useState({ answer: a.answer, confidence: a.confidence });
  const [text, setText] = useState(a.answer);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(a.confidence === "inferred");
  const inferred = saved.confidence === "inferred";
  const gaps = gapsIn(text);

  function confirm() {
    setNote(null);
    start(async () => {
      const r = await confirmInferredAnswer(a.id, text).catch(() => null);
      if (r?.ok) {
        setSaved({ answer: text.trim(), confidence: "verified" });
        setNote({ ok: true, text: "Saved to memory." });
      } else setNote({ ok: false, text: r?.error ?? "That did not save. Please try again." });
    });
  }

  return (
    <li className="py-3">
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer">
          <span className="font-medium">{a.question}</span>{" "}
          <span className={`tag whitespace-nowrap ${inferred ? "tag-warn" : "tag-ok"}`}>{inferred ? "AI Inferred: Review" : "Verified"}</span>
        </summary>
        <div className="mt-2 space-y-2">
          <textarea aria-label={`Answer to ${a.question}`} value={text} onChange={(e) => { setText(e.target.value); setNote(null); }} maxLength={4000} className="textarea ta-grow" />
          {gaps.length > 0 && <p className="text-sm notice notice-warn">Fill in before using: {gaps.join(", ")}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {(inferred || text.trim() !== saved.answer) && (
              <button type="button" onClick={confirm} disabled={pending || !text.trim()} className="btn btn-primary">{pending ? "Saving…" : inferred ? "Confirm & Save to Memory" : "Save change"}</button>
            )}
            {inferred ? <span className="hint">Check it is true for you. You can copy it once you confirm.</span> : <CopyButton text={text} label="Copy answer" />}
            <span role="status" className={`text-sm ${note?.ok ? "text-ok" : "text-bad"}`}>{note?.text}</span>
          </div>
        </div>
      </details>
    </li>
  );
}
