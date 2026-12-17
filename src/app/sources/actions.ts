"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { addSource, checkSource, dismissFound, followChannel, followFeed, removeSource, saveFound, sourcesEnabled, watchCompanies, type WatchResult } from "@/lib/services/sources";
import { UserError } from "@/lib/services/types";
import { captureServerEvent } from "@/lib/posthog-server";

async function ctx() {
  if (!sourcesEnabled()) notFound();
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}
const back = (fd: FormData) => {
  const b = String(fd.get("back") ?? "");
  return b.startsWith("/sources") ? b : "/sources";
};
const id = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export async function addSourceAction(fd: FormData) {
  const c = await ctx();
  let name = "";
  await runAction("/sources", () => `Following ${name}. Choose "Check now" to see its jobs.`, async () => {
    const s = await addSource(c, { board: String(fd.get("board") ?? ""), company: String(fd.get("company") ?? "") });
    name = s.company;
    await captureServerEvent(c.userId, "source_followed", { source_type: "board", board: String(fd.get("board") ?? "") });
  });
}

const jobs = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

export async function followChannelAction(fd: FormData) {
  const c = await ctx();
  let msg = "";
  await runAction("/sources", () => msg, async () => {
    const { source, roles, result } = await followChannel(c, id(fd, "channel"));
    await captureServerEvent(c.userId, "source_followed", { source_type: "channel", jobs_listed: result.listed });
    msg = `Following ${source.company}. ${result.listed ? `${jobs(result.listed)} for your roles added below.` : roles ? `It has no jobs for “${roles}” today. Other job titles may find more: change your roles in your profile.` : "It has no jobs today."} It is read again every morning.`;
  });
}

export async function followFeedAction(fd: FormData) {
  const c = await ctx();
  let msg = "";
  await runAction("/sources", () => msg, async () => {
    const { source, google, result } = await followFeed(c, { url: id(fd, "url"), name: id(fd, "name") });
    await captureServerEvent(c.userId, "source_followed", { source_type: "feed", jobs_listed: result.listed });
    msg = `Following ${source.company}. ${result.listed ? `${jobs(result.listed)} added.` : google ? "It has no jobs yet: Google adds them as it finds new pages." : "It lists no jobs right now."} It is read again every morning.`;
  });
}

export type WatchState = { results?: WatchResult[]; roles?: string; error?: string };

export async function watchCompaniesAction(_: WatchState, fd: FormData): Promise<WatchState> {
  const c = await ctx();
  const roles = id(fd, "roles").trim().slice(0, 200);
  try {
    const results = await watchCompanies(c, { companies: id(fd, "companies").slice(0, 600), roles });
    revalidatePath("/sources");
    return { results, roles };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    console.error("[company lookup failed]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");
    return { error: "Something went wrong. Please try again." };
  }
}

export async function checkSourceAction(fd: FormData) {
  const c = await ctx();
  let msg = "";
  await runAction(back(fd), () => msg, async () => {
    const r = await checkSource(c, id(fd, "source_id"));
    msg = `${r.listed} open ${r.listed === 1 ? "job" : "jobs"} listed, ${r.added} new${r.gone ? `, ${r.gone} no longer listed` : ""}.`;
  });
}

export async function removeSourceAction(fd: FormData) {
  const c = await ctx();
  await runAction("/sources", "Removed, with the jobs found there. Jobs you saved stay on your board.", () => removeSource(c, id(fd, "source_id")));
}

export async function dismissAction(fd: FormData) {
  const c = await ctx();
  const undo = fd.get("undo") === "1";
  await runAction(back(fd), undo ? "Job shown again." : "Job hidden.", () => dismissFound(c, id(fd, "found_id"), !undo));
}

export async function saveFoundAction(fd: FormData) {
  const c = await ctx();
  let jobId = "";
  let msg = "";
  await runAction(back(fd), () => msg, async () => {
    const r = await saveFound(c, id(fd, "found_id"));
    jobId = r.job.id;
    await captureServerEvent(c.userId, "found_job_saved", { job_id: r.job.id, created: r.created });
    msg = r.created
      ? r.full ? "Saved to your board." : "Saved to your board. The full description could not be read, so add it from the posting."
      : "Already on your board.";
  }, undefined, () => `/jobs/${jobId}`);
}
