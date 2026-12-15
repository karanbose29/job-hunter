"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { recordExternalOpenAction } from "@/app/track/actions";

/**
 * Records the application before the candidate leaves, then opens the employer's
 * page in a new tab. When they come back to this tab we refresh, so the
 * "Did you submit?" question appears. Opening a page is never counted as applying.
 */
export function OpenEmployerSite({ applicationId, defaultUrl, label = "Continue on employer site", main = true, buttonOnly = false }: {
  applicationId: string; defaultUrl: string; label?: string; main?: boolean;
  /** Only the button, opening the saved link: the link itself is changed where the full form is. */
  buttonOnly?: boolean;
}) {
  const router = useRouter();
  const [url, setUrl] = useState(defaultUrl);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router]);

  async function go() {
    setError("");
    setBusy(true);
    // Open the tab during the click so pop-up blockers allow it; point it at the site after we have recorded the visit.
    const tab = window.open("", "_blank");
    const res = await recordExternalOpenAction(applicationId, url);
    setBusy(false);
    if (!res.ok) {
      tab?.close();
      setError(res.error);
      return;
    }
    if (tab) {
      tab.opener = null;
      tab.location.href = res.url;
    } else {
      window.location.href = res.url;
    }
    router.refresh();
  }

  const button = (
    <button type="button" onClick={go} disabled={busy} className={`btn whitespace-nowrap ${main ? "btn-primary" : ""}`}>
      {busy ? "Saving…" : label}
    </button>
  );
  if (buttonOnly) {
    return (
      <>
        {button}
        {error && <p role="alert" className="notice notice-err basis-full">{error}</p>}
      </>
    );
  }

  return (
    <div className="space-y-2">
      <label htmlFor={`emp-${applicationId}`} className="label">Employer application link</label>
      <div className="flex flex-wrap sm:flex-nowrap gap-2">
        <input id={`emp-${applicationId}`} className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://careers.example.com/jobs/123" />
        {button}
      </div>
      {error && <p role="alert" className="notice notice-err">{error}</p>}
      <p className="hint">We record that you opened it; opening it never counts as applying. When you come back, tell us if you submitted it.</p>
    </div>
  );
}
