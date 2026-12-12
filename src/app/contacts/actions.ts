"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { UserError } from "@/lib/services/types";
import {
  addPerson, addTask, deleteContact, deleteTask, removePerson, saveContact, setTaskDone, updatePerson, updateTask, type ContactInput,
} from "@/lib/services/crm";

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

// ---------- people on a job ----------

export async function addPersonAction(fd: FormData) {
  const c = await ctx();
  const jobId = get(fd, "job_id");
  const contactId = get(fd, "contact_id");
  await runAction(back(fd, `/jobs/${jobId}`), "Added to this job.", () =>
    addPerson(c, jobId, get(fd, "role"), contactId ? { contactId } : { input: contactFields(fd) }));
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
