"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { trackFoundAction } from "@/app/hunt/actions";
import { FailureNotice } from "./FailureNotice";
import { prepareJob, type Failure } from "./prepare";

/** Prepares one job on the candidate's own key, then opens it for review. A match not on the tracker yet is saved first. */
export function PrepareButton({ foundId, jobId, title, main = true }: { foundId: string | null; jobId: string | null; title: string; main?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tracked, setTracked] = useState(jobId);

  async function go() {
    setBusy(true);
    setFailure(null);
    let id = tracked;
    if (!id) {
      const saved = await trackFoundAction(foundId!).catch(() => null);
      if (!saved?.ok) {
        setBusy(false);
        setFailure({ status: saved?.status ?? 0, message: saved?.error ?? "Something went wrong. Please try again." });
        return;
      }
      id = saved.value.jobId;
      setTracked(id);
    }
    const r = await prepareJob(id);
    if (!r.ok) {
      setBusy(false);
      setFailure(r);
      return;
    }
    // Without a usable key any more, the server saved a request to finish by hand instead.
    router.push(r.value.status === "prepared" ? `/hunt?view=ready&job=${id}` : `/hunt?view=matches&job=${id}`);
    router.refresh();
  }

  return (
    <>
      <button type="button" onClick={go} disabled={busy} className={main ? "btn btn-primary" : "btn"}>
        {busy ? "Preparing…" : "Prepare"}<span className="sr-only"> {title}</span>
      </button>
      <div aria-live="polite" className={busy || failure ? "order-last basis-full space-y-2" : "sr-only"}>
        {busy && <><div className="hunt-progress" aria-hidden="true" /><p className="hint">Drafting your CV wording and cover note. This usually takes under a minute.</p></>}
        {failure && <FailureNotice failure={failure} />}
        {failure && tracked && <Link href={`/hunt?view=matches&job=${tracked}`} className="link text-sm">Prepare it with your own AI app instead</Link>}
      </div>
    </>
  );
}
