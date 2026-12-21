import Link from "next/link";
import { redirect } from "next/navigation";
import { BoardShot } from "@/components/BoardShot";
import { Flash } from "@/components/Flash";
import { Icon } from "@/components/Icon";
import { MatchPreview } from "@/components/MatchPreview";
import { hostedCopy, hostedEnabled, hostedEngine } from "@/lib/ai/hosted";
import { byokEnabled } from "@/lib/services/ai-connections";
import { GUIDE, minutes } from "@/lib/tutorials";
import { sourcesEnabled } from "@/lib/services/sources";
import { createClient } from "@/lib/supabase/server";

export default async function Home({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) redirect("/dashboard");
  // The page describes what works in this deployment: drafts by Job Hunter's AI, else on the
  // candidate's own key, else copying prepared requests into the AI app they already use.
  const [hosted, engine] = await Promise.all([hostedEnabled(), hostedEngine()]);
  const ai = hostedCopy(engine);
  const byok = byokEnabled();
  const agentReady = hosted || byok;
  const intro = (
    <div className="space-y-5">
      <h1 className="landing-title text-balance">Know what&apos;s worth pursuing.</h1>
      <p className="text-lg leading-7 text-secondary max-w-[34em]">
        {hosted ? "See which open roles fit your CV, get a tailored CV and cover note drafted for each, and check every line before you apply."
          : byok ? "See which open roles fit your CV, tailor each application with your own AI key, and check every line before you apply."
          : "See which open roles fit your CV, tailor each application with the AI app you already use, and check every line before you apply."}
      </p>
      <ul className="landing-trust">
        {["No background scraping", byok && !hosted ? "Your AI key is stored encrypted" : "No AI key or card needed", "You approve every word"].map((t) => (
          <li key={t}><Icon name="check" size={18} className="text-ok" />{t}</li>
        ))}
      </ul>
    </div>
  );
  return (
    <>
      <Flash ok={sp.ok} err={sp.err} />
      {sourcesEnabled() ? <MatchPreview intro={intro} below={<BoardShot />} agentReady={agentReady} hosted={hosted} /> : (
        <>
          <div className="pt-4 pb-12 lg:py-14 space-y-6">{intro}<Link href="/login" className="btn btn-primary btn-lg">Get started</Link></div>
          <BoardShot />
        </>
      )}
      <section id="see-it" aria-labelledby="see-it-title" className="max-w-3xl pt-10 space-y-3 scroll-mt-4">
        <h2 id="see-it-title">See it in {minutes(GUIDE.seconds)}</h2>
        <p className="text-secondary">Karan, who built Job Hunter, walks you through every page, from your profile to tracking your applications.</p>
        <video className="tutorial-video" src={GUIDE.src} poster={GUIDE.poster} controls playsInline preload="metadata" aria-label="Job Hunter complete guide video, with captions">
          Your browser can&apos;t play this video. <a href={GUIDE.src} className="link">Open it on its own</a>.
        </video>
      </section>
      <section id="your-own-ai" className="max-w-3xl pt-10 pb-6 space-y-2 scroll-mt-4">
        <h2>{hosted ? "How drafting works" : "How using your own AI works"}</h2>
        {hosted ? (
          <ul className="list-disc pl-5 space-y-1">
            <li>Press Prepare on a job and Job Hunter&apos;s AI drafts your CV wording and a cover note. There is nothing to set up, and 5 applications a month are free.</li>
            <li>It uses only the facts you approved, and we flag anything your CV does not support. It runs on {ai.name}, and only after you agree.</li>
            <li>You read and approve each draft, then apply on the employer&apos;s own site.{byok && " You can also use your own AI app or key."}</li>
          </ul>
        ) : byok ? (
          <ul className="list-disc pl-5 space-y-1">
            <li>You connect your own Gemini, OpenAI, Anthropic or OpenRouter key. It is stored encrypted, and we never show it again.</li>
            <li>It is used only when you ask for a tailored CV or answers. Your provider bills you directly; we add no charge.</li>
            <li>You read and approve each draft, then apply on the employer&apos;s own site.</li>
          </ul>
        ) : (
          <ul className="list-disc pl-5 space-y-1">
            <li>Job Hunter prepares a request from your approved profile and the job ad. You paste it into your own ChatGPT, Claude or Gemini.</li>
            <li>You paste the reply back. We check it against your CV and flag anything your CV does not support.</li>
            <li>You read and approve each line, then apply on the employer&apos;s own site.</li>
          </ul>
        )}
        <p className="text-sm text-muted">Finding matches uses no AI. Your first 30 days are free, with no card.</p>
      </section>
    </>
  );
}
