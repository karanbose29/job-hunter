"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { UserError } from "@/lib/services/types";
import {
  addPerson, addTask, deleteContact, deleteTask, markAsked, removePerson, saveContact, setTaskDone, updatePerson, updateTask, type ContactInput,
} from "@/lib/services/crm";
import { countNew, importContacts, removeImported, tagContacts, type ImportResult } from "@/lib/services/referrals";

async function ctx() {
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}
const get = (fd: FormData, k: string) => String(fd.get(k) ?? "");
/** Where to return after the action: a path on this site only. */
const back = (fd: FormData, fallback: string) => {
  const b = get(fd, "back");
  return /^\/(?![/\\])/.test(b) ? b : fallback;
};
const contactFields = (fd: FormData): Partial<ContactInput> => ({
  name: get(fd, "name"), company: get(fd, "company"), title: get(fd, "title"), email: get(fd, "email"),
  phone: get(fd, "phone"), profile_url: get(fd, "profile_url"), how_we_know: get(fd, "how_we_know"), notes: get(fd, "notes"),
  relationship_strength: get(fd, "relationship_strength") || undefined,
});

// ---------- contacts ----------

export async function saveContactAction(fd: FormData) {
  const c = await ctx();
  const id = get(fd, "id");
  let saved = "";
  await runAction(back(fd, "/contacts"), id ? "Contact saved." : "Contact added.", async () => {
    saved = await saveContact(c, contactFields(fd), id || undefined);
  }, undefined, () => (id ? back(fd, `/contacts/${saved}`) : `/contacts/${saved}`));
}

export async function deleteContactAction(fd: FormData) {
  const c = await ctx();
  await runAction(back(fd, "/contacts"), "Contact deleted. Their tasks are kept.", async () => {
    if (get(fd, "confirm") !== "yes") throw new UserError("Tick the box to confirm.");
    await deleteContact(c, get(fd, "id"));
  }, "/contacts");
}

/** One part of a file the candidate chose. The browser read it and sends only the rows they asked to import. */
export async function importContactsAction(source: string, rows: unknown): Promise<{ ok: true; result: ImportResult } | { ok: false; error: string }> {
  const c = await ctx();
  try {
    return { ok: true, result: await importContacts(c, source, rows) };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message };
    console.error("[import contacts]", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return { ok: false, error: "Something went wrong. Please try again; people already imported are not added twice." };
  }
}

/** For people in a file kept on this device: how many would be new. */
export async function countNewAction(rows: unknown): Promise<{ ok: true; new: number; room: number; newAt: number[] } | { ok: false }> {
  const c = await ctx();
  try {
    return { ok: true, ...(await countNew(c, rows)) };
  } catch {
    return { ok: false };
  }
}

export async function removeImportedAction(fd: FormData) {
  const c = await ctx();
  let n = 0;
  await runAction(back(fd, "/contacts"), () => `${n} imported ${n === 1 ? "contact" : "contacts"} removed.`, async () => {
    if (get(fd, "confirm") !== "yes") throw new UserError("Tick the box to confirm.");
    n = await removeImported(c, get(fd, "source"));
  }, "/contacts?view=table");
}

export async function tagContactsAction(fd: FormData) {
  const c = await ctx();
  let n = 0;
  await runAction(back(fd, "/contacts?view=table"), () => `${n} ${n === 1 ? "contact" : "contacts"} updated.`, async () => {
    n = await tagContacts(c, fd.getAll("id").map(String), { company: get(fd, "company"), strength: get(fd, "strength") });
  });
}

// ---------- people on a job ----------

export async function addPersonAction(fd: FormData) {
  const c = await ctx();
  const jobId = get(fd, "job_id");
  const contactId = get(fd, "contact_id");
  await runAction(back(fd, `/jobs/${jobId}`), "Added to this job.", () =>
    addPerson(c, jobId, get(fd, "role"), contactId ? { contactId } : { input: contactFields(fd) }));
}

export async function markAskedAction(fd: FormData) {
  const c = await ctx();
  const jobId = get(fd, "job_id");
  await runAction(back(fd, `/jobs/${jobId}`), "Marked as asked.", () => markAsked(c, jobId, get(fd, "contact_id")));
}

export async function updatePersonAction(fd: FormData) {
  const c = await ctx();
  await runAction(back(fd, "/contacts"), "Saved.", () =>
    updatePerson(c, get(fd, "link_id"), { role: get(fd, "role"), referral_status: get(fd, "referral_status"), last_contacted_on: get(fd, "last_contacted_on") }));
}

export async function removePersonAction(fd: FormData) {
  const c = await ctx();
  await runAction(back(fd, "/contacts"), "Removed from this job. The contact is kept.", () => removePerson(c, get(fd, "link_id")));
}

// ---------- tasks ----------

export async function addTaskAction(fd: FormData) {
  const c = await ctx();
  await runAction(back(fd, "/tasks"), "Task added.", () =>
    addTask(c, { title: get(fd, "title"), due_on: get(fd, "due_on"), jobId: get(fd, "job_id") || undefined, contactId: get(fd, "contact_id") || undefined }));
}

export async function updateTaskAction(fd: FormData) {
  const c = await ctx();
  await runAction(back(fd, "/tasks"), "Task saved.", () => updateTask(c, get(fd, "id"), { title: get(fd, "title"), due_on: get(fd, "due_on") }));
}

export async function finishTaskAction(fd: FormData) {
  const c = await ctx();
  const done = get(fd, "done") !== "0";
  await runAction(back(fd, "/tasks"), done ? "Task done." : "Task reopened.", () => setTaskDone(c, get(fd, "id"), done));
}

export async function deleteTaskAction(fd: FormData) {
  const c = await ctx();
  await runAction(back(fd, "/tasks"), "Task deleted.", () => deleteTask(c, get(fd, "id")));
}
