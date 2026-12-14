import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { createClient } from "@/lib/supabase/server";
import { PROVIDERS, enabledProviders, isProvider } from "@/lib/auth-providers";
import { afterSignIn } from "@/lib/share";
import { record } from "@/lib/usage";

const creds = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(8, "Use a password of at least 8 characters.").max(200),
});

async function signIn(formData: FormData) {
  "use server";
  // A job shared while signed out: return to it after signing in (and keep it across a retry).
  const next = afterSignIn(formData.get("next"));
  const keep = next ? `&next=${encodeURIComponent(next)}` : "";
  const parsed = creds.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) redirect(`/login?err=${encodeURIComponent(parsed.error.issues[0].message)}${keep}`);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error?.code === "email_not_confirmed") {
    redirect(`/login?err=${encodeURIComponent("Please confirm your email first: click the link in the newest email we sent you.")}${keep}`);
  }
  if (error) redirect(`/login?err=${encodeURIComponent("Email or password is incorrect.")}${keep}`);
  redirect(next ?? "/hunt");
}

async function signUp(formData: FormData) {
  "use server";
  const parsed = creds.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) redirect(`/login?err=${encodeURIComponent(parsed.error.issues[0].message)}`);
  const supabase = await createClient();
  // Send the confirmation link back to this site; Supabase only accepts URLs on its redirect allow-list.
  const origin = (await headers()).get("origin");
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: origin ? { emailRedirectTo: `${origin}/auth/confirm` } : undefined,
  });
  if (error?.status === 429) {
    redirect(`/login?err=${encodeURIComponent("We just sent you an email. Please wait a minute before trying again.")}`);
  }
  if (error) redirect(`/login?err=${encodeURIComponent(error.message)}`);
  // An address that already has an account comes back with no identities.
  if (data.user?.identities?.length) await record(data.user.id, "account_created", { with: "email" });
  if (!data.session) redirect(`/login?ok=${encodeURIComponent("Check your email to confirm your account, then sign in.")}`);
  redirect("/profile");
}

async function signInWithProvider(formData: FormData) {
  "use server";
  const provider = formData.get("provider");
  if (!isProvider(provider) || !(await enabledProviders()).includes(provider)) {
    redirect(`/login?err=${encodeURIComponent("That sign-in option is not available.")}`);
  }
  const origin = (await headers()).get("origin");
  const supabase = await createClient();
  // Supabase sends the browser to Google or LinkedIn, then back to /auth/confirm with a one-time code.
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: origin ? `${origin}/auth/confirm?via=${provider}` : undefined },
  });
  if (error || !data.url) redirect(`/login?err=${encodeURIComponent(`Could not start sign-in with ${PROVIDERS[provider]}. Please try again.`)}`);
  redirect(data.url);
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const providers = await enabledProviders();
  const next = afterSignIn(sp.next);
  return (
    <section className="max-w-sm space-y-4">
      <h1>Sign in or create an account</h1>
      <Flash ok={sp.ok} err={sp.err} />
      {next && <p className="notice">Sign in to save the job you shared.</p>}
      <form className="card space-y-3">
        {next && <input type="hidden" name="next" value={next} />}
        <div>
          <label htmlFor="email" className="label">Email</label>
          <input id="email" name="email" type="email" autoComplete="email" required className="input" />
        </div>
        <div>
          <label htmlFor="password" className="label">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" minLength={8} required className="input" />
          <p className="hint mt-1">At least 8 characters.</p>
        </div>
        <div className="flex gap-2">
          <SubmitButton formAction={signIn} className="btn btn-primary">Sign in</SubmitButton>
          <SubmitButton formAction={signUp}>Create account</SubmitButton>
        </div>
      </form>
      {providers.length > 0 && (
        <form action={signInWithProvider} className="space-y-2">
          <p className="hint text-center">or</p>
          {providers.map((p) => (
            <SubmitButton key={p} name="provider" value={p} className="btn w-full">
              Continue with {PROVIDERS[p]}
            </SubmitButton>
          ))}
        </form>
      )}
      <p className="hint"><Link href="/forgot-password" className="link">Forgot your password?</Link></p>
      <p className="hint">By creating an account you agree to the <Link href="/terms" className="link">terms</Link> and our <Link href="/privacy" className="link">privacy notice</Link>.</p>
    </section>
  );
}
