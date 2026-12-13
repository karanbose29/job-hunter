import Link from "next/link";
import { redirect } from "next/navigation";
import { BoardShot } from "@/components/BoardShot";
import { Flash } from "@/components/Flash";
import { Icon } from "@/components/Icon";
import { MatchPreview } from "@/components/MatchPreview";
import { byokEnabled } from "@/lib/services/ai-connections";
import { sourcesEnabled } from "@/lib/services/sources";
import { createClient } from "@/lib/supabase/server";

export default async function Home({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) redirect("/hunt");
  // Until candidates can connect a key in this deployment, the page describes what works today:
  // copying prepared requests into the AI app they already use.
  const agentReady = byokEnabled();
  const intro = (
    <div className="space-y-5">
      <h1 className="landing-title text-balance">Know what&apos;s worth pursuing.</h1>
      <p className="text-lg leading-7 text-secondary max-w-[34em]">
        {agentReady
          ? "See which open roles fit your CV, tailor each application with your own AI key, and check every line before you apply."
          : "See which open roles fit your CV, tailor each application with the AI app you already use, and check every line before you apply."}
      </p>
      <ul className="landing-trust">
        {["No background scraping", agentReady ? "Your AI key is stored encrypted" : "No AI key or card needed", "You approve every word"].map((t) => (
          <li key={t}><Icon name="check" size={18} className="text-ok" />{t}</li>
        ))}
      </ul>
    </div>
  );
  return (
    <>
      <Flash ok={sp.ok} err={sp.err} />
      {sourcesEnabled() ? <MatchPreview intro={intro} below={<BoardShot />} agentReady={agentReady} /> : (
        <>
          <div className="pt-4 pb-12 lg:py-14 space-y-6">{intro}<Link href="/login" className="btn btn-primary btn-lg">Get started</Link></div>
          <BoardShot />
        </>
      )}
      <section id="your-own-ai" className="max-w-3xl pt-10 pb-6 space-y-2 scroll-mt-4">
        <h2>How using your own AI works</h2>
        {agentReady ? (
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
