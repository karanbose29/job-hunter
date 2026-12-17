"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { ACTION_KEY } from "@/lib/assistant";
import { markFollowedUp } from "@/lib/services/applications";
import { addToWatchlist, rememberChoice, removeFromWatchlist } from "@/lib/services/assistant";

async function ctx() {
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}
/** Back to the page the form came from (the dashboard, a job or Hunt), never another site. */
const back = (fd: FormData) => {
  const b = String(fd.get("back") ?? "");
  return /^\/(dashboard|jobs\/[0-9a-f-]{36}|hunt)(\?[^#]*)?$/i.test(b) ? b : "/dashboard";
};
const key = (fd: FormData) => String(fd.get("key") ?? "");

export async function snoozeSuggestionAction(fd: FormData) {
  const c = await ctx();
  const days = Number(fd.get("days"));
  await runAction(back(fd), `Snoozed for ${days} days.`, () => rememberChoice(c, { key: key(fd), status: "snoozed", days }));
}

export async function dismissSuggestionAction(fd: FormData) {
  const c = await ctx();
  await runAction(back(fd), "Dismissed.", () => rememberChoice(c, { key: key(fd), status: "dismissed", reason: String(fd.get("reason") ?? "") }));
}

/** Done. A follow-up is recorded on the card itself, which restarts its clock. */
export async function completeSuggestionAction(fd: FormData) {
  const c = await ctx();
  const m = ACTION_KEY.exec(key(fd));
  await runAction(back(fd), m?.[1] === "follow_up" ? "Follow-up recorded." : "Marked done.", async () => {
    if (m?.[1] === "follow_up") await markFollowedUp(c, m[2]);
    else await rememberChoice(c, { key: key(fd), status: "completed" });
  });
}

export async function watchCompanyAction(fd: FormData) {
  const c = await ctx();
  const name = String(fd.get("company") ?? "");
  await runAction(back(fd), "Added to your watchlist.", () => addToWatchlist(c, name));
}

export async function unwatchCompanyAction(fd: FormData) {
  const c = await ctx();
  await runAction(back(fd), "Removed from your watchlist.", () => removeFromWatchlist(c, String(fd.get("id") ?? "")));
}
