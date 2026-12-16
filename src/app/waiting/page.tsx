import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { signOutAction } from "@/app/session-actions";
import { runAction } from "@/lib/action";
import { requireUser } from "@/lib/auth";
import { JOIN_COOKIE, normaliseInviteCode, readJoinCookie } from "@/lib/beta";
import { UserError } from "@/lib/services/types";

export const metadata = { title: "You're on the list · Job Hunter" };

async function saveDetailsAction(formData: FormData) {
  "use server";
  const { supabase } = await requireUser({ waitingOk: true });
  await runAction("/waiting", "Thanks, saved.", async () => {
    const { error } = await supabase.rpc("save_join_details", { p_role: String(formData.get("role") ?? ""), p_city: String(formData.get("city") ?? "") });
    if (error) throw new Error(error.message);
  });
}

async function codeAction(formData: FormData) {
  "use server";
  const { supabase } = await requireUser({ waitingOk: true });
  const code = normaliseInviteCode(formData.get("code"));
  await runAction("/waiting", "You're in.", async () => {
    if (!code) throw new UserError("Enter your invite code.");
    const { data, error } = await supabase.rpc("claim_join", { p_source: null, p_code: code });
    if (error) throw new Error(error.message);
    if (!(data as { code_ok?: boolean }).code_ok) throw new UserError("That invite code is not valid, has expired or has been used up.");
  }, "/dashboard");
}

export default async function WaitingPage({ searchParams }: PageProps<"/waiting">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser({ waitingOk: true });

  // A /join link's group and code reach Google and LinkedIn sign-ups here (email sign-ups already
  // carried them). Safe to repeat: the group is recorded once and a code is used only while waiting.
  const join = readJoinCookie((await cookies()).get(JOIN_COOKIE)?.value);
  if (join.source || join.code) {
    const { data } = await supabase.rpc("claim_join", { p_source: join.source || null, p_code: join.code || null });
    if ((data as { status?: string } | null)?.status === "approved") redirect("/dashboard");
  }

  const { data: row } = await supabase.from("beta_access").select("status, wanted_role, wanted_city").eq("user_id", user.id).maybeSingle();
  if (!row || row.status === "approved") redirect("/dashboard");

  if (row.status === "declined") {
    return (
      <section className="mx-auto w-full max-w-[480px] space-y-4 sm:pt-6">
        <div className="card space-y-3 sm:p-6!">
          <h1 className="text-2xl leading-tight">Not this time</h1>
          <p>We could not offer you a place in this round of the Job Hunter beta. Thank you for your interest.</p>
          <p className="text-sm text-secondary">We delete accounts like yours after 30 days. You can delete it now in <Link href="/account" className="link">Settings</Link>.</p>
          <form action={signOutAction}><SubmitButton className="btn">Sign out</SubmitButton></form>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto w-full max-w-[480px] space-y-4 sm:pt-6">
      <div className="card space-y-4 sm:p-6!">
        <div>
          <h1 className="text-2xl leading-tight">You&apos;re on the list</h1>
          <p className="mt-1 text-secondary">
            Job Hunter is in a small beta, and we let people in a few at a time. We will email {user.email ? <strong>{user.email}</strong> : "you"} as soon as you are in.
          </p>
        </div>
        <Flash ok={sp.ok} err={sp.err} />

        <form action={saveDetailsAction} className="space-y-3">
          <p className="text-sm">While you wait, tell us what you are looking for. It helps us let in the people Job Hunter can help most.</p>
          <div>
            <label htmlFor="role" className="label">Role you want</label>
            <input id="role" name="role" defaultValue={row.wanted_role ?? ""} maxLength={100} placeholder="For example, Product manager" className="input min-h-11" />
          </div>
          <div>
            <label htmlFor="city" className="label">City</label>
            <input id="city" name="city" defaultValue={row.wanted_city ?? ""} maxLength={100} placeholder="For example, Bengaluru or Remote" className="input min-h-11" />
          </div>
          <SubmitButton className="btn">Save</SubmitButton>
        </form>

        <form action={codeAction} className="space-y-2 border-t border-border pt-4">
          <label htmlFor="code" className="label">Have an invite code?</label>
          <div className="flex gap-2">
            <input id="code" name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={40} className="input min-h-11 uppercase" />
            <SubmitButton className="btn btn-primary">Use code</SubmitButton>
          </div>
        </form>
      </div>
      <p className="hint px-1">
        Changed your mind? Delete your account in <Link href="/account" className="link">Settings</Link>. Accounts still waiting after 30 days are deleted.
      </p>
      <form action={signOutAction} className="px-1"><SubmitButton className="btn-link">Sign out</SubmitButton></form>
    </section>
  );
}
