import Link from "next/link";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Flash } from "@/components/Flash";
import { ProviderLogo } from "@/components/ProviderLogo";
import { SubmitButton } from "@/components/SubmitButton";
import { createClient } from "@/lib/supabase/server";
import { PROVIDERS, enabledProviders, isProvider } from "@/lib/auth-providers";
import { afterSignIn } from "@/lib/share";
import { JOIN_COOKIE, approvalRequired, normaliseInviteCode, readJoinCookie } from "@/lib/beta";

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
  redirect(next ?? "/dashboard");
}

async function signUp(formData: FormData) {
  "use server";
  const parsed = creds.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) redirect(`/login?err=${encodeURIComponent(parsed.error.issues[0].message)}`);
  const supabase = await createClient();
  // Send the confirmation link back to this site; Supabase only accepts URLs on its redirect allow-list.
  const origin = (await headers()).get("origin");
  // During the beta, the new account's group link and code decide whether it waits for approval
  // (handle_new_user_beta_access reads them from the metadata). A typed code wins over the link's.
  const join = readJoinCookie((await cookies()).get(JOIN_COOKIE)?.value);
  const code = normaliseInviteCode(formData.get("invite_code")) || join.code;
  const meta = { ...(code ? { invite_code: code } : {}), ...(join.source ? { join_source: join.source } : {}) };
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: {
      ...(origin ? { emailRedirectTo: `${origin}/auth/confirm` } : {}),
      ...(Object.keys(meta).length ? { data: meta } : {}),
    },
  });
  if (error?.status === 429) {
    redirect(`/login?err=${encodeURIComponent("We just sent you an email. Please wait a minute before trying again.")}`);
  }
  if (error) redirect(`/login?err=${encodeURIComponent(error.message)}`);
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
  const approval = await approvalRequired();
  const linkCode = readJoinCookie((await cookies()).get(JOIN_COOKIE)?.value).code;
  return (
    <section className="mx-auto w-full max-w-[400px] sm:pt-6">
      <div className="card sm:p-6!">
        <h1 className="text-2xl leading-tight">Sign in to Job Hunter</h1>
        <p className="mt-1 text-sm text-secondary">New here? The same form creates your account.</p>
        <div className="mt-5 space-y-4">
          <Flash ok={sp.ok} err={sp.err} />
          {next && <p className="notice">Sign in to save the job you shared.</p>}
          {!next && sp.from === "preview" && <p className="notice">Create a free account to open these jobs. Then add your CV once more, and they appear in Jobs with new ones as they open.</p>}
          {approval && (
            <p className="notice">
              {linkCode
                ? "Your invite is ready: create your account and you can start straight away."
                : "Job Hunter is in a small beta. Already have an account? Sign in as usual. New here? Create your account with Google, LinkedIn or email, and we will email you as soon as you are in."}
            </p>
          )}
          {providers.length > 0 && (
            <>
              <form action={signInWithProvider} className="space-y-2.5">
                {providers.map((p) => (
                  <SubmitButton key={p} name="provider" value={p} className={`btn btn-lg w-full justify-center${p === "google" ? " btn-google" : ""}`}>
                    <ProviderLogo provider={p} />
                    Continue with {PROVIDERS[p]}
                  </SubmitButton>
                ))}
              </form>
              <p className="or-divider hint">or use email</p>
            </>
          )}
          <form className="space-y-3">
            {next && <input type="hidden" name="next" value={next} />}
            <div>
              <label htmlFor="email" className="label">Email</label>
              <input id="email" name="email" type="email" autoComplete="email" required className="input min-h-11" />
            </div>
            <div>
              <label htmlFor="password" className="label">Password</label>
              <input id="password" name="password" type="password" autoComplete="current-password" minLength={8} required className="input min-h-11" />
              <p className="hint mt-1">At least 8 characters.</p>
            </div>
            {approval && !linkCode && (
              <div>
                <label htmlFor="invite_code" className="label">Invite code <span className="hint">(optional)</span></label>
                <input id="invite_code" name="invite_code" type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={40} className="input min-h-11 uppercase" />
                <p className="hint mt-1">Have a code? It lets you in straight away. No code is fine too.</p>
              </div>
            )}
            <div className="space-y-2.5 pt-1">
              <SubmitButton formAction={signIn} className="btn btn-lg btn-primary w-full justify-center">Sign in</SubmitButton>
              <SubmitButton formAction={signUp} className="btn btn-lg w-full justify-center">Create account</SubmitButton>
            </div>
          </form>
          <p className="hint"><Link href="/forgot-password" className="link">Forgot your password?</Link></p>
        </div>
      </div>
      <p className="hint mt-4 px-1">By creating an account you agree to the <Link href="/terms" className="link">terms</Link> and our <Link href="/privacy" className="link">privacy notice</Link>.</p>
    </section>
  );
}
