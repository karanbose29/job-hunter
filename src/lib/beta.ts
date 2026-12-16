import "server-only";
import { anonClient } from "@/lib/supabase/anon";

/**
 * Whether new accounts need an invite (public.beta_settings, migration 20261225100000). The check
 * itself runs in Supabase's "before user created" hook; this only decides whether the sign-in
 * page shows the invite notice and code field. On any failure (or before the migration is
 * applied) it says no, so the page never claims an invite is needed when it is not.
 */
export async function inviteOnly(): Promise<boolean> {
  try {
    const { data, error } = await anonClient().rpc("invite_only");
    return !error && data === true;
  } catch {
    return false;
  }
}

/** An invite code as typed: trimmed and in capitals, as the codes are stored. Empty means none. */
export function normaliseInviteCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase().slice(0, 40) : "";
}

/** Shown when Google or LinkedIn sign-up is refused because the email was not invited. */
export const NOT_INVITED_VIA_PROVIDER =
  "Job Hunter is invite-only for now, and this email is not on the invite list. Create your account with email and your invite code, or email hello@job-hunter.tech to ask for one.";

/**
 * Whether a failed Google or LinkedIn return was the invite check refusing a new account. Supabase
 * passes the hook's message back in error_description; only our own fixed text is ever shown, so
 * nothing from the address bar reaches the page.
 */
export function refusedForInvite(errorDescription: string | null): boolean {
  return !!errorDescription && /invite-only|invite code/i.test(errorDescription);
}
