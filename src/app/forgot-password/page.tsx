import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { createClient } from "@/lib/supabase/server";

const SENT = "If there is an account for that email, we have sent a link to reset your password. It works once, for one hour, in this browser.";

async function requestReset(formData: FormData) {
  "use server";
  const parsed = z.string().trim().email().safeParse(formData.get("email"));
  if (!parsed.success) redirect(`/forgot-password?err=${encodeURIComponent("Enter a valid email address.")}`);
  const origin = (await headers()).get("origin");
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, {
    redirectTo: origin ? `${origin}/auth/confirm?next=/reset-password` : undefined,
  });
  if (error?.status === 429) {
    redirect(`/forgot-password?err=${encodeURIComponent("We just sent an email. Please wait a minute before trying again.")}`);
  }
  if (error) console.error("[reset request failed]", error.status ?? "", error.code ?? "");
  // Same answer whether or not the account exists, so this page cannot be used to find out who has an account.
  redirect(`/forgot-password?ok=${encodeURIComponent(SENT)}`);
}

export default async function ForgotPasswordPage({ searchParams }: PageProps<"/forgot-password">) {
  const sp = await searchParams;
  return (
    <section className="max-w-sm space-y-4">
      <h1>Reset your password</h1>
      <Flash ok={sp.ok} err={sp.err} />
      <form action={requestReset} className="card space-y-3">
        <div>
          <label htmlFor="email" className="label">Email</label>
          <input id="email" name="email" type="email" required autoComplete="email" className="input" />
        </div>
        <SubmitButton className="btn btn-primary">Send reset link</SubmitButton>
      </form>
      <p className="hint"><Link href="/login" className="link">Back to sign in</Link></p>
    </section>
  );
}
