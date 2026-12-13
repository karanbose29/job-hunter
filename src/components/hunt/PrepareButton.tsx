"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { trackFoundAction } from "@/app/hunt/actions";
import { FailureNotice } from "./FailureNotice";
import type { DonorMatch } from "@/lib/fit/match";
import { adaptJob, prepareJob, type Failure } from "./prepare";

/**
 * Prepares one job on the candidate's own key, then opens it for review. A match not on the tracker
 * yet is saved first. With a similar earlier package, adapting it comes first and a full run second;
 * `fresh` is false when there is too little of the month's allowance left for a full run.
 */
export function PrepareButton({ foundId, jobId, title, main = true, donor = null, fresh = true }: {
  foundId: string | null; jobId: string | null; title: string; main?: boolean; donor?: DonorMatch | null; fresh?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"adapt" | "fresh" | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tracked, setTracked] = useState(jobId);

  async function go(how: "adapt" | "fresh") {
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
    const r = how === "adapt" && donor ? await adaptJob(id, donor.donorApplicationId) : await prepareJob(id);
    if (!r.ok) {
      setBusy(null);
      setFailure(r);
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
          <button type="button" onClick={() => go("adapt")} disabled={busy !== null} className={main ? "btn btn-primary" : "btn"}>
            {busy === "adapt" ? "Adapting…" : `Adapt from ${donor.donorCompany}`}<span className="sr-only"> for {title}</span>
          </button>
        </>
      )}
      {(fresh || !donor) && (
        <button type="button" onClick={() => go("fresh")} disabled={busy !== null} className={main && !donor ? "btn btn-primary" : "btn"}>
          {busy === "fresh" ? "Preparing…" : donor ? "Generate Fresh" : "Prepare"}<span className="sr-only">{donor ? " for" : ""} {title}</span>
        </button>
      )}
      <div aria-live="polite" className={busy || failure ? "order-last basis-full space-y-2" : "sr-only"}>
        {busy && <><div className="hunt-progress" aria-hidden="true" /><p className="hint">{busy === "adapt" ? "Adapting your CV wording and writing a new cover note." : "Drafting your CV wording and cover note."} This usually takes under a minute.</p></>}
        {failure && <FailureNotice failure={failure} />}
        {failure && tracked && <Link href={`/hunt?view=matches&job=${tracked}`} className="link text-sm">Prepare it with your own AI app instead</Link>}
      </div>
    </>
  );
}
