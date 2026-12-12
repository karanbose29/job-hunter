"use server";
import { redirect } from "next/navigation";
import { unsubscribe } from "@/lib/services/alerts";
import { anonClient } from "@/lib/supabase/anon";

export async function unsubscribeAction(fd: FormData) {
  const t = String(fd.get("t") ?? "");
  let ok = false;
  try {
    ok = await unsubscribe(anonClient(), t);
  } catch {
    ok = false;
  }
  redirect(`/unsubscribe?done=${ok ? "1" : "0"}`);
}
