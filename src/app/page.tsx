import Link from "next/link";
import { Flash } from "@/components/Flash";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function Home({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) redirect("/track");
  return (
    <section className="max-w-2xl py-10 space-y-5">
      <Flash ok={sp.ok} err={sp.err} />
      <h1 className="text-3xl">Your job search, organised and honest.</h1>
      <p className="text-lg text-muted">
        Upload your CV once, check how well a role fits, prepare truthful applications with the AI app you already use,
        and track every application and next step in one private place.
      </p>
      <ul className="list-disc pl-5 space-y-1">
        <li>Your profile is built from your CV, and nothing is used until you approve it.</li>
        <li>Fit checks show evidence and gaps, not made-up scores.</li>
        <li>Use your own ChatGPT, Claude or Gemini. We never invent experience for you.</li>
        <li>Your first 30 days are free. No card needed.</li>
      </ul>
      <Link href="/login" className="btn btn-primary">Get started</Link>
    </section>
  );
}
