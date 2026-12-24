"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { readCvAgainAction } from "@/app/profile/actions";
import { useHostedAi } from "@/components/HostedAi";
import { AgreeNotice } from "@/components/hunt/AgreeNotice";

/** `ask` is true until the candidate has agreed to Job Hunter's AI; `edited`, when a read would replace changes they made. */
export type ReadAgainOffer = { ask: boolean; edited: boolean };
const OFFLINE = "The connection dropped. Reload the page to see whether your CV was read.";

/** Offered when the CV reader seems to have missed jobs. Nothing is sent until the candidate presses it and has agreed. */
export function ReadAgain({ offer, unsaved, onReading }: { offer: ReadAgainOffer; unsaved: boolean; onReading: (reading: boolean) => void }) {
  const ai = useHostedAi();
  const router = useRouter();
  const [at, setStep] = useState<"offer" | "replace" | "agree" | "reading">("offer");
  // Their yes to losing saved changes. A save can finish while they are being asked to agree: then they are asked this first.
  const [replace, setReplace] = useState(false);
  const step = at === "agree" && offer.edited && !replace ? "replace" : at;
  const [agreed, setAgreed] = useState(!offer.ask);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function read(agree: boolean, replaceEdits = replace) {
    setMessage(null);
    if (!agreed && !agree) return setStep("agree");
    setStep("reading");
    onReading(true);
    const r = await readCvAgainAction({ agree, replaceEdits }).catch(() => ({ ok: false as const, status: 0, message: OFFLINE }));
    onReading(false);
    if (r.ok && r.result === "read") return router.replace("/profile?ok=" + encodeURIComponent("We read your CV again. Check each job, date and skill before approving."));
    if (!r.ok && r.status === 428) { setAgreed(false); return setStep("agree"); }
    if (agree) setAgreed(true);
    setReplace(false);
    setStep("offer");
    setMessage(r.ok ? { text: "The AI found no more jobs in your CV, so your draft is unchanged. Add what is missing yourself.", error: false } : { text: r.message, error: true });
  }

  return (
    <section aria-labelledby="h-read-again" className="profile-sheet min-w-0"><div className="py-5 grid gap-3">
      <div>
        <h2 id="h-read-again" className="text-[15px] font-semibold">Is a job missing?</h2>
        <p className="m-0 text-sm">Your CV has dates for jobs we could not read. Job Hunter&apos;s AI can read it again. It is free, and replaces the work history, education and skills in this draft.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {step === "replace" ? (
          <div role="group" aria-label="Replace your changes" className="grid gap-2">
            <p className="m-0 text-sm">You have changed this draft. Reading your CV again replaces your changes to work history, education and skills.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary" autoFocus onClick={() => { setReplace(true); read(false, true); }}>Replace my changes</button>
              <button type="button" className="btn" onClick={() => setStep("offer")}>Keep them</button>
            </div>
          </div>
        ) : step !== "agree" && (
          <button type="button" className="btn" disabled={step === "reading" || unsaved} onClick={() => (offer.edited ? setStep("replace") : read(false))}>
            {step === "reading" ? "Reading your CV…" : "Read my CV again"}
          </button>
        )}
        {step === "agree" && <AgreeNotice forReading onAgree={() => read(true)} onCancel={() => { setReplace(false); setStep("offer"); }} />}
      </div>
      {step === "offer" && <p className="hint m-0 text-sm">{unsaved ? "Save your changes first." : `Sends your CV's text to ${ai.to}, without your email, phone number, links or your name where we know it.`}</p>}
      <p role="status" className="m-0 text-sm empty:hidden">{step === "reading" ? "This can take up to a minute. You can edit your draft when it is done." : message && !message.error ? message.text : ""}</p>
      {message?.error && <p role="alert" className="m-0 text-sm text-bad">{message.text}</p>}
    </div></section>
  );
}
