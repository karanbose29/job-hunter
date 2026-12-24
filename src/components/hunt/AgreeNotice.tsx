"use client";
import Link from "next/link";
import { useHostedAi } from "@/components/HostedAi";

/**
 * Asked before anything is first sent to Job Hunter's AI, and again if /admin moves it to another company. Agreeing starts what the candidate pressed.
 * The line above the toggle stays visible: it says who gets their details and that continuing is a yes.
 * `forCv`: asked from Improve CV on the profile page; `forSkills`: from the Skills section; `forReading`: to read an uploaded CV again. The same yes covers all of them, so the details name each.
 */
export function AgreeNotice({ onAgree, onCancel, forCv = false, forSkills = false, forReading = false }: { onAgree: () => void; onCancel: () => void; forCv?: boolean; forSkills?: boolean; forReading?: boolean }) {
  const ai = useHostedAi();
  return (
    <div role="group" aria-label="Agree to AI drafting" className="order-last basis-full space-y-2 pt-1">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={onAgree} aria-describedby="agree-line" autoFocus>{forReading ? "Agree and read my CV" : forSkills ? "Agree and find skills" : forCv ? "Agree and improve" : "Agree and prepare"}</button>
        <button type="button" className="btn" onClick={onCancel}>Not now</button>
      </div>
      <div className="text-xs leading-5 text-muted">
        <p id="agree-line">By continuing, you agree to {ai.name} {forReading ? "reading the text of your CV" : forSkills ? "finding skills in your CV lines" : forCv ? "rewording your CV from your profile and answers" : "drafting this from your profile"}. We ask again only if Job Hunter&apos;s AI moves to another company.</p>
        <details>
          <summary className="w-fit cursor-pointer py-1 underline">What is shared</summary>
          <p className="max-w-[46rem]">
            For applications: your approved profile facts, headline, skills and years of experience, any new screening questions, and the job&apos;s details.
            To improve your CV: your experience lines, skills and the answers you type.
            To find skills: your headline, experience lines and skills.
            {forReading && " To read your CV again: its text. We take out your email, phone number, links and your name where we know it, but anything else in it is sent as it is. For everything else, "}
            {forReading ? "we" : "We"} do not add your name, email or phone number. They go to {ai.to}. {ai.terms}{" "}
            You can turn it off in Settings at any time. <Link href="/privacy#job-hunter-ai" className="underline">Privacy notice</Link>
          </p>
        </details>
      </div>
    </div>
  );
}
