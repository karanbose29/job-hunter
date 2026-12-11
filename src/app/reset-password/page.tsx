import { redirect } from "next/navigation";
import { z } from "zod";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { createClient } from "@/lib/supabase/server";

const schema = z.object({
  password: z.string().min(8, "Use a password of at least 8 characters.").max(200),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { message: "The two passwords do not match." });

async function setPassword(formData: FormData) {
  "use server";
  const parsed = schema.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) redirect(`/reset-password?err=${encodeURIComponent(parsed.error.issues[0].message)}`);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect(`/forgot-password?err=${encodeURIComponent("Your reset link has expired. Request a new one.")}`);
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error?.code === "same_password") redirect(`/reset-password?err=${encodeURIComponent("Choose a password you have not used here before.")}`);
  if (error?.code === "weak_password") redirect(`/reset-password?err=${encodeURIComponent("That password is too weak. Try a longer one.")}`);
  if (error) {
    console.error("[password update failed]", error.status ?? "", error.code ?? "");
    redirect(`/reset-password?err=${encodeURIComponent("We could not change your password. Request a new reset link and try again.")}`);
  }
  // Sign out everywhere else, so an old session cannot outlive the reset.
  await supabase.auth.signOut({ scope: "others" });
  redirect(`/account?ok=${encodeURIComponent("Your password has been changed.")}`);
}

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const sp = await searchParams;
  return (
    <section className="max-w-sm space-y-4">
      <h1>Choose a new password</h1>
      <Flash ok={sp.ok} err={sp.err} />
      <form action={setPassword} className="card space-y-3">
        <div>
          <label htmlFor="password" className="label">New password</label>
          <input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" className="input" />
          <p className="hint">At least 8 characters.</p>
        </div>
        <div>
          <label htmlFor="confirm" className="label">Type it again</label>
          <input id="confirm" name="confirm" type="password" required minLength={8} autoComplete="new-password" className="input" />
        </div>
        <SubmitButton className="btn btn-primary">Save new password</SubmitButton>
      </form>
    </section>
  );
}
