"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { saveAlertSettings } from "@/lib/services/alerts";

export async function saveAlertsAction(fd: FormData) {
  const { supabase, user } = await requireUser();
  const on = (k: string) => fd.get(k) === "on";
  const emailOn = fd.get("email_enabled") === "on";
  await runAction("/alerts", emailOn ? "Saved. Email alerts are on." : "Saved. Email alerts are off.", () =>
    saveAlertSettings({ supabase, userId: user.id }, {
      email_enabled: emailOn, frequency: fd.get("frequency") === "daily" ? "daily" : "weekly", weekday: Number(fd.get("weekday") ?? 1),
      include_tasks: on("include_tasks"), include_follow_ups: on("include_follow_ups"), include_jobs: on("include_jobs"),
    }));
}
