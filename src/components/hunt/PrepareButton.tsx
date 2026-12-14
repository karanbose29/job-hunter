"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { trackFoundAction } from "@/app/hunt/actions";
import { AgreeNotice } from "./AgreeNotice";
import { FailureNotice } from "./FailureNotice";
import type { DonorMatch } from "@/lib/fit/match";
import { adaptJob, prepareJob, type Failure } from "./prepare";

/**
 * Prepares one job with Job Hunter's AI or the candidate's own key, then opens it for review. A match not on the tracker
 * yet is saved first. With a similar earlier package, adapting it comes first and a full run second;
 * `fresh` is false when there is too little of the month's allowance left for a full run. `ask` is
 * true until the candidate has agreed to their facts being sent to Job Hunter's AI.
 */
export function PrepareButton({ foundId, jobId, title, main = true, donor = null, fresh = true, ask = false }: {
  foundId: string | null; jobId: string | null; title: string; main?: boolean; donor?: DonorMatch | null; fresh?: boolean; ask?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"adapt" | "fresh" | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tracked, setTracked] = useState(jobId);
  const [asking, setAsking] = useState<"adapt" | "fresh" | null>(null);

  async function go(how: "adapt" | "fresh", agree = false) {
    setAsking(ask && !agree ? how : null);
    if (ask && !agree) return;
    setBusy(how);
    setFailure(null);
    let id = tracked;
    if (!id) {
      const saved = await trackFoundAction(foundId!).catch(() => null);
      if (!saved?.ok) {
        setBusy(null);
        setFailure({ status: saved?.status ?? 0, message: saved?.error ?? "Something went wrong. Please try again." });
        return;
      }
      id = saved.value.jobId;
      setTracked(id);
    }
    const r = how === "adapt" && donor ? await adaptJob(id, donor.donorApplicationId, agree) : await prepareJob(id, undefined, agree);
    if (!r.ok) {
      setBusy(null);
      setFailure(r);
      if (agree) router.refresh(); // the agreement is saved even when the draft failed
      return;
    }
    // Without a usable key any more, the server saved a request to finish by hand instead.
    router.push(r.value.status === "prepared" ? `/hunt?view=ready&job=${id}` : `/hunt?view=matches&job=${id}`);
    router.refresh();
  }

  return (
    <>
      {donor && (
        <>
          <p className="basis-full text-sm">
            <span className="tag tag-ok">{donor.similarityPct}% similar to your {donor.donorCompany} package</span>{" "}
            <span className="hint">Adapting it uses a quarter of a run.</span>
          </p>
          <button type="button" onClick={() => go("adapt")} disabled={busy !== null} className={main && !asking ? "btn btn-primary" : "btn"}>
            {busy === "adapt" ? "Adapting…" : `Adapt from ${donor.donorCompany}`}<span className="sr-only"> for {title}</span>
          </button>
        </>
      )}
      {(fresh || !donor) && (
        <button type="button" onClick={() => go("fresh")} disabled={busy !== null} className={main && !donor && !asking ? "btn btn-primary" : "btn"}>
          {busy === "fresh" ? "Preparing…" : donor ? "Generate Fresh" : "Prepare"}<span className="sr-only">{donor ? " for" : ""} {title}</span>
        </button>
      )}
      {asking && <AgreeNotice onAgree={() => go(asking, true)} onCancel={() => setAsking(null)} />}
      <div aria-live="polite" className={busy || failure ? "order-last basis-full space-y-2" : "sr-only"}>
        {busy && <><div className="hunt-progress" aria-hidden="true" /><p className="hint">{busy === "adapt" ? "Adapting your CV wording and writing a new cover note." : "Drafting your CV wording and cover note."} This usually takes under a minute.</p></>}
        {failure && <FailureNotice failure={failure} />}
        {failure && tracked && <Link href={`/hunt?view=matches&job=${tracked}`} className="link text-sm">Prepare it with your own AI app instead</Link>}
      </div>
    </>
  );
}
