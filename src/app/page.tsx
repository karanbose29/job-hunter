import Link from "next/link";
import { redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { MatchPreview } from "@/components/MatchPreview";
import { byokEnabled } from "@/lib/services/ai-connections";
import { sourcesEnabled } from "@/lib/services/sources";
import { createClient } from "@/lib/supabase/server";

export default async function Home({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) redirect("/track");
  // Until candidates can connect a key in this deployment, the page describes what works today:
  // copying prepared requests into the AI app they already use.
  const agentReady = byokEnabled();
  const intro = (
    <div className="space-y-5">
      <h1 className="landing-title text-balance">Your personal job-hunt agent.</h1>
      <p className="text-lg text-muted max-w-prose">
        {agentReady
          ? "Bring your own AI key, skip the scraping, and review tailored applications before they go out."
          : "See which open roles fit your CV, tailor each application with the AI app you already use, and review everything before it goes out."}
      </p>
      <ul className="landing-trust">
        <li>Zero background scraping</li>
        <li>{agentReady ? "Encrypted BYOK keys" : "No AI key or card needed"}</li>
        <li>Human approval before every submit</li>
      </ul>
    </div>
  );
  return (
    <>
      <Flash ok={sp.ok} err={sp.err} />
      {sourcesEnabled() ? <MatchPreview intro={intro} agentReady={agentReady} /> : <div className="py-10 space-y-5">{intro}<Link href="/login" className="btn btn-primary">Get started</Link></div>}
      <section id="your-own-ai" className="max-w-3xl border-t border-border mt-6 pt-6 pb-4 space-y-2 scroll-mt-4">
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
