"use server";
import { redirect } from "next/navigation";
import { unsubscribeMarketing } from "@/lib/services/email-choices";
import { anonClient } from "@/lib/supabase/anon";

export async function unsubscribeUpdatesAction(fd: FormData) {
  const t = String(fd.get("t") ?? "");
  let ok = false;
  try {
    ok = await unsubscribeMarketing(anonClient(), t);
  } catch {
    ok = false;
  }
  redirect(`/unsubscribe/updates?done=${ok ? "1" : "0"}`);
}
