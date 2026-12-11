"use server";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { addSource, checkSource, dismissFound, removeSource, saveFound, sourcesEnabled } from "@/lib/services/sources";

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
  });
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
  await runAction("/sources", "Board removed, with the jobs found on it. Jobs you saved stay on your board.", () => removeSource(c, id(fd, "source_id")));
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
    msg = r.created
      ? r.full ? "Saved to your board." : "Saved to your board. The full description could not be read, so add it from the posting."
      : "Already on your board.";
  }, undefined, () => `/jobs/${jobId}`);
}
