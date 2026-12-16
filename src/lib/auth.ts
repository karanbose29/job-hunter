import "server-only";
import { redirect } from "next/navigation";
import { betaStatus } from "@/lib/beta";
import { createClient } from "@/lib/supabase/server";

/**
 * Verified user for the current request (JWT checked by Supabase), or redirect to sign-in.
 * Accounts waiting for beta approval, or declined, go to /waiting, except where `waitingOk` is set:
 * the waiting page itself and Settings, so they can still delete their account or download it.
 */
export async function requireUser(opts: { waitingOk?: boolean } = {}) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect("/login");
  if (!opts.waitingOk && (await betaStatus(supabase, data.user.id)) !== "approved") redirect("/waiting");
  return { supabase, user: data.user };
}
