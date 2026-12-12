import "server-only";
import { createClient } from "@supabase/supabase-js";

/** A client with only the public key and no session: for the few public functions (unsubscribe, scheduled alerts). */
export function anonClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** The public address used in emails. */
export const appUrl = (fallback: string) => (process.env.APP_URL || fallback).replace(/\/$/, "");
