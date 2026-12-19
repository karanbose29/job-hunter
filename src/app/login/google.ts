"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { afterSignIn } from "@/lib/share";
import { afterProviderSignIn } from "@/lib/auth/after-provider";

const FAILED = "Sign-in with Google did not finish. Please try again, or use your email and password.";

/**
 * Google's own button on our login page hands us an ID token (a JWT Google signed for our client id).
 * Supabase checks it, and that its nonce matches the one this page made, then signs the person in.
 */
export async function signInWithGoogleToken(credential: unknown, nonce: unknown, next: unknown): Promise<{ err: string }> {
  if (typeof credential !== "string" || typeof nonce !== "string" || credential.length > 8192 || !/^[\w-]{20,100}$/.test(nonce)) {
    return { err: FAILED };
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithIdToken({ provider: "google", token: credential, nonce });
  if (error) return { err: FAILED };
  const jar = await cookies();
  await afterProviderSignIn(supabase, { get: (n) => jar.get(n)?.value, delete: (n) => jar.delete(n) }, "google");
  redirect(afterSignIn(next) ?? "/profile");
}
