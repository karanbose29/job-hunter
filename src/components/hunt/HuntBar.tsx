"use client";
import Link from "next/link";
import { extraRunsText, INSIDER_RUNS, runsNum } from "@/lib/credits";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { BatchItem, BatchSummary } from "@/lib/services/hunt";
import { AgreeNotice } from "./AgreeNotice";
import { FailureNotice } from "./FailureNotice";
import { prepareBatch, type Failure } from "./prepare";

export type HuntBarProps = {
  /** The candidate's own provider and model, or null with no usable key. */
  engine: string | null;
  /** Job Hunter's AI does the drafting (there is no usable key of their own); `ask` until they agree to it. */
  hosted?: { ask: boolean } | null;
  /** Whether they could connect their own key. */
  canConnect?: boolean;
  /** A key is saved but its provider refused it last time. */
  keyRejected: boolean;
  /** remaining counts every run usable now; monthly, extra and insiderWaiting split it up (Job Hunter's AI only). */
  quota: { cap: number; remaining: number; resets: string; monthly?: number; extra?: number; insiderWaiting?: number; suggestInsiders?: boolean };
  /** Matches waiting to be prepared. */
  matches: number;
  /** Whether running it is the screen's main action. */
  main?: boolean;
  /** The order the matches are shown in; the run picks the top ones in that order. */
  sort?: "fit" | "pay";
};

const OUTCOME: Record<BatchItem["outcome"], { label: string; tag: string }> = {
  prepared: { label: "Ready for review", tag: "tag-ok" },
  handoff: { label: "Finish in your AI app", tag: "tag-warn" },
  skipped_quota: { label: "Skipped, no runs left", tag: "tag-warn" },
  error: { label: "Not prepared", tag: "tag-bad" },
};
const BATCH = 5;

/** What drafts for the candidate (Job Hunter's AI or their own key), the runs left this month, and the button that prepares their best matches. */
export function HuntBar({ engine, hosted = null, canConnect = true, keyRejected, quota, matches, main = true, sort = "fit" }: HuntBarProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BatchSummary | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [asking, setAsking] = useState(false);

  if (!engine && !hosted) {
    return (
      <div className="card flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="flex-1 min-w-60 text-sm">
          {keyRejected
            ? "Your AI provider rejected your key last time. Connect a new one to prepare jobs automatically, or prepare them below with your own AI app."
            : "Connect your free Gemini key, or an OpenAI or Anthropic key, to tailor applications automatically. Or prepare them below by copying a request into your own AI app."}
        </p>
        <Link href="/account#ai-engine" className="btn">{keyRejected ? "Replace your key" : "Connect a key"}</Link>
      </div>
    );
  }

  const count = Math.min(BATCH, matches, Math.floor(quota.remaining));
  const monthly = quota.monthly ?? quota.remaining;
  async function run(agree = false) {
    setAsking(!!hosted?.ask && !agree);
    if (hosted?.ask && !agree) return;
    setBusy(true);
    setResult(null);
    setFailure(null);
    const r = await prepareBatch(BATCH, agree, sort);
    setBusy(false);
    if (r.ok) setResult(r.value);
    else setFailure(r);
    router.refresh();
  }

  return (
    <section aria-label="Hunt Agent" className="card space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex-1 min-w-60 space-y-0.5">
          <p className="flex flex-wrap items-center gap-2"><span className="tag tag-ok">{hosted ? "Included" : "Connected"}</span> <span className="font-medium">{hosted ? "Job Hunter's AI drafts your CV wording and cover note" : engine}</span></p>
          <p className="hint">
            <strong>{runsNum(monthly)} of {quota.cap}</strong> {hosted ? "free " : ""}runs left this month{hosted ? extraRunsText({ monthly, extra: quota.extra ?? 0, insiderWaiting: quota.insiderWaiting ?? 0 }) : ""}{quota.remaining === 0 || (hosted && quota.remaining < 1) ? `; they reset on ${quota.resets}` : `. Each job uses one, or a quarter when adapted from a similar package${hosted ? "" : ", billed by your AI provider, not by Job Hunter"}`}.
            {hosted && quota.remaining < 1 && <> Until then you can prepare jobs below with your own AI app{canConnect && <>, or <Link href="/account#ai-engine" className="link">connect your own AI key</Link></>}.</>}
            {hosted && quota.suggestInsiders && <> Running low? <Link href="/account#insiders" className="link">Join Job Hunter Insiders</Link> for {INSIDER_RUNS} extra runs, or <Link href="/account#invite" className="link">invite a friend</Link>.</>}
            {keyRejected && <> Your own AI key was rejected last time, so it is not being used. <Link href="/account#ai-engine" className="link">Replace your key</Link></>}
          </p>
        </div>
        <button type="button" onClick={() => run()} disabled={busy || count === 0} className={main && !asking ? "btn btn-primary" : "btn"}>
          {busy ? "Preparing…" : count > 1 ? `Run Hunt on top ${count} by ${sort}` : count === 1 ? `Run Hunt on top match by ${sort}` : "Run Hunt"}
        </button>
      </div>
      {asking && <AgreeNotice onAgree={() => run(true)} onCancel={() => setAsking(false)} />}
      <div aria-live="polite">
        {busy && (
          <div className="space-y-1.5">
            <div className="hunt-progress" aria-hidden="true" />
            <p className="text-sm">Drafting your CV wording and cover notes, two jobs at a time. This can take two or three minutes; keep this page open.</p>
          </div>
        )}
        {result && (
          <div className="space-y-2">
            <p className="text-sm font-medium">
              {result.items.length === 0 ? "No matches are waiting to be prepared." : `${result.succeeded} of ${result.items.length} prepared. Nothing has been sent; review each one first.`}
            </p>
            <ul className="text-sm divide-y divide-[var(--line)]">
              {result.items.map((i) => (
                <li key={i.foundJobId} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="mr-auto min-w-0">{i.title}, {i.company}{i.outcome === "error" && <span className="block text-bad">{i.message}</span>}</span>
                  <span className={`tag ${OUTCOME[i.outcome].tag}`}>{OUTCOME[i.outcome].label}</span>
                  {i.outcome === "prepared" && <Link href={`/hunt?view=ready&job=${i.jobId}`} className="link">Review<span className="sr-only"> {i.title}</span></Link>}
                  {i.outcome === "handoff" && <Link href={`/hunt?view=matches&job=${i.jobId}`} className="link">Open<span className="sr-only"> {i.title}</span></Link>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {failure && <FailureNotice failure={failure} />}
    </section>
  );
}
