import Link from "next/link";
import { CvWizard } from "@/components/cv/CvWizard";
import { requireUser } from "@/lib/auth";
import { MAX_PASTE_CHARS } from "@/lib/cv/intake";
import { getCvBuildState, lastCvText } from "@/lib/services/cv-generate";

export const metadata = { title: "Build your CV" };
// One AI call of up to a minute, with short retries when the provider is overloaded.
export const maxDuration = 120;

/** Build a CV from five questions or pasted text. The result is a draft profile to check and approve. */
export default async function BuildCvPage() {
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const [state, lastCv] = await Promise.all([getCvBuildState(ctx), lastCvText(ctx)]);
  const left = Math.max(0, state.allowed - state.used);
  const builds = (n: number) => `${n} Free ${n === 1 ? "Build" : "Builds"}`;
  return (
    <section className="max-w-2xl space-y-5" aria-label="Build your CV">
      <div className="space-y-2">
        <p className="m-0 text-sm"><Link href="/profile" className="link">Back to your profile</Link></p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1>Build your CV</h1>
          {left === 0 ? <span className="tag">{state.used} of {state.allowed} Free CV {state.allowed === 1 ? "Build" : "Builds"} Used</span> : state.hosted && <span className="tag tag-ok">{builds(left)} Available</span>}
        </div>
        <p className="m-0 text-muted">Answer five questions or paste your LinkedIn profile. You get a clean, one-column CV in Word that applicant tracking systems can read. You check every line before it is used.</p>
        {state.hasDraft && <p className="hint m-0">This replaces your current draft profile. An approved profile stays in use until you approve the new one.</p>}
      </div>
      <CvWizard state={state} lastCv={lastCv ? lastCv.slice(0, MAX_PASTE_CHARS) : null} />
    </section>
  );
}
