"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { ACTION_KEY } from "@/lib/assistant";
import { markFollowedUp } from "@/lib/services/applications";
import { addToWatchlist, rememberChoice, removeFromWatchlist, undoChoice } from "@/lib/services/assistant";
import { checkedIn, sendAsk, undoReferral } from "@/lib/services/referral-asks";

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
/** Back, without an Undo offer or list message left over from an earlier choice. */
const plain = (to: string) => {
  const [path, query = ""] = to.split("?");
  const q = new URLSearchParams(query);
  q.delete("undo");
  q.delete("unask");
  q.delete("at");
  q.delete("open");
  const rest = q.toString();
  return rest ? `${path}?${rest}` : path;
};
/** Back after a choice about a suggestion: the message shows in the list, with Undo when `k` is given. */
const toList = (to: string, k?: string) => {
  const [path, query = ""] = plain(to).split("?");
  const q = new URLSearchParams(query);
  q.set("at", "list");
  if (k) q.set("undo", k);
  return `${path}?${q.toString()}`;
};

export async function snoozeSuggestionAction(fd: FormData) {
  const c = await ctx();
  const days = Number(fd.get("days"));
  await runAction(plain(back(fd)), `Snoozed for ${days} days.`, () => rememberChoice(c, { key: key(fd), status: "snoozed", days }), toList(back(fd), key(fd)));
}

export async function dismissSuggestionAction(fd: FormData) {
  const c = await ctx();
  await runAction(plain(back(fd)), "Dismissed.", () => rememberChoice(c, { key: key(fd), status: "dismissed", reason: String(fd.get("reason") ?? "") }), toList(back(fd), key(fd)));
}

/**
 * Done. A follow-up is recorded on the card itself, which restarts its clock; that has no Undo, as
 * taking a follow-up back off the card would need a database change.
 */
export async function completeSuggestionAction(fd: FormData) {
  const c = await ctx();
  const m = ACTION_KEY.exec(key(fd));
  if (m?.[1] === "follow_up") {
    await runAction(plain(back(fd)), "Follow-up recorded. The 7-day clock starts again.", () => markFollowedUp(c, m[2]), toList(back(fd)));
  }
  await runAction(plain(back(fd)), "Marked done.", () => rememberChoice(c, { key: key(fd), status: "completed" }), toList(back(fd), key(fd)));
}

export async function undoSuggestionAction(fd: FormData) {
  const c = await ctx();
  await runAction(plain(back(fd)), "Back on your list.", () => undoChoice(c, key(fd)), toList(back(fd)));
}

/** Back after a referral row's button: the message shows in the list, with Undo. */
const toListUndoing = (to: string, token: string) => {
  const [path, query = ""] = toList(to).split("?");
  const q = new URLSearchParams(query);
  q.set("unask", token);
  return `${path}?${q.toString()}`;
};

export async function sentAskAction(fd: FormData) {
  const c = await ctx();
  let token = "";
  await runAction(plain(back(fd)), "Marked as asked. If nothing changes in 7 days, a check-in shows here.",
    async () => { token = await sendAsk(c, String(fd.get("job_id") ?? ""), String(fd.get("contact_id") ?? "")); }, undefined, () => toListUndoing(back(fd), token));
}

export async function checkedInAction(fd: FormData) {
  const c = await ctx();
  let token = "";
  await runAction(plain(back(fd)), "Noted. When they answer, update it under People on the job.",
    async () => { token = await checkedIn(c, String(fd.get("link_id") ?? "")); }, undefined, () => toListUndoing(back(fd), token));
}

export async function undoReferralAction(fd: FormData) {
  const c = await ctx();
  await runAction(plain(back(fd)), "Put back as it was.", () => undoReferral(c, String(fd.get("token") ?? "")), toList(back(fd)));
}

export async function watchCompanyAction(fd: FormData) {
  const c = await ctx();
  const name = String(fd.get("company") ?? "");
  await runAction(plain(back(fd)), "Added to your watchlist.", () => addToWatchlist(c, name));
}

export async function unwatchCompanyAction(fd: FormData) {
  const c = await ctx();
  await runAction(plain(back(fd)), "Removed from your watchlist.", () => removeFromWatchlist(c, String(fd.get("id") ?? "")));
}
