/** B1 contacts, people on applications, and tasks, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { deleteAccount, exportAll } from "@/lib/services/account";
import { addJob, deleteJob } from "@/lib/services/applications";
import {
  addPerson, addTask, contactOptions, deleteContact, deleteTask, doneTasks, getContact, listContacts, listPeople, markAsked, openTasks,
  referralAsks, removePerson, saveContact, setTaskDone, updatePerson, updateTask,
} from "@/lib/services/crm";
import { UserError } from "@/lib/services/types";
import { todayInIndia } from "@/lib/dates";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });

type U = { supabase: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}

describe("B1 contacts", () => {
  it("adds, validates, searches, pages and edits contacts", async () => {
    const u = await makeUser();
    await expect(saveContact(u, { name: " " })).rejects.toThrow(/Add a name/);
    await expect(saveContact(u, { name: "X", email: "not-an-email" })).rejects.toThrow(/email address/);
    await expect(saveContact(u, { name: "X", profile_url: "javascript:alert(1)" })).rejects.toThrow(/https/);
    const id = await saveContact(u, { name: "Priya Nair", company: "Example Fintech", email: "priya.n@example.com" });
    await saveContact(u, { name: "Rahul Mehta", company: "Acme" });
    expect((await listContacts(u, "fintech")).rows.map((c) => c.name)).toEqual(["Priya Nair"]);
    expect((await listContacts(u, "%")).rows).toHaveLength(2); // % is not a wildcard from the search box
    await saveContact(u, { name: "Priya Nair", title: "Talent partner" }, id);
    expect((await getContact(u, id))!.contact).toMatchObject({ title: "Talent partner", company: "" });
    // 120 contacts with the same timestamp are all reachable, 50 a page.
    const at = new Date().toISOString();
    await admin.from("contacts").insert(Array.from({ length: 118 }, (_, i) => ({ user_id: u.userId, name: `Bulk ${i}`, created_at: at })));
    const seen = new Set<string>();
    let page = await listContacts(u);
    for (;;) {
      page.rows.forEach((r) => seen.add(r.id));
      if (!page.older) break;
      page = await listContacts(u, "", page.older, "older");
    }
    expect(seen.size).toBe(120);
    expect(await contactOptions(u)).toHaveLength(120);
  });

  it("caps contacts at 2,000", async () => {
    const u = await makeUser();
    expect((await admin.from("contacts").insert(Array.from({ length: 1999 }, (_, i) => ({ user_id: u.userId, name: `C${i}` })))).error).toBeNull();
    await saveContact(u, { name: "The last one" });
    await expect(saveContact(u, { name: "One more" })).rejects.toThrow(/up to 2,000/);
  });
});

describe("B1 people on a job", () => {
  it("adds existing and new people, tracks referrals and last contact, and removes them", async () => {
    const u = await makeUser();
    const { job } = await addJob(u, { title: "Product Manager", company: "Example Fintech", description: "x" });
    const priya = await saveContact(u, { name: "Priya Nair" });
    await addPerson(u, job.id, "referrer", { contactId: priya });
    await expect(addPerson(u, job.id, "recruiter", { contactId: priya })).rejects.toThrow(/already on this job/);
    await addPerson(u, job.id, "recruiter", { input: { name: "Sam Recruiter", email: "sam@example.com" } });
    await expect(addPerson(u, job.id, "boss", { contactId: priya })).rejects.toBeInstanceOf(UserError);
    let people = await listPeople(u, (await u.supabase.from("applications").select("id").eq("job_id", job.id).single()).data!.id);
    expect(people.map((p) => [p.contact.name, p.role, p.referral_status])).toEqual([["Priya Nair", "referrer", "not_asked"], ["Sam Recruiter", "recruiter", null]]);
    const ref = people[0];
    await updatePerson(u, ref.id, { role: "referrer", referral_status: "referred", last_contacted_on: "2026-12-01" });
    await expect(updatePerson(u, ref.id, { role: "referrer", last_contacted_on: "2999-01-01" })).rejects.toThrow(/future/);
    // Changing the role away from referrer clears the referral status.
    await updatePerson(u, people[1].id, { role: "hiring_manager", referral_status: "referred" });
    const appId = (await u.supabase.from("applications").select("id").eq("job_id", job.id).single()).data!.id;
    people = await listPeople(u, appId);
    expect(people.map((p) => [p.role, p.referral_status, p.last_contacted_on])).toEqual([["referrer", "referred", "2026-12-01"], ["hiring_manager", null, null]]);
    expect((await getContact(u, priya))!.jobs).toMatchObject([{ role: "referrer", referral_status: "referred", job: { title: "Product Manager" } }]);
    // The database also refuses a referral status on a non-referrer.
    const bad = await u.supabase.from("application_contacts").update({ referral_status: "asked" }).eq("id", people[1].id);
    expect(bad.error).toBeTruthy();
    await removePerson(u, ref.id);
    expect(await listPeople(u, appId)).toHaveLength(1);
    expect(await getContact(u, priya)).not.toBeNull();
  });

  it("marks a referral request as sent, without undoing an agreement, and lists where each stands", async () => {
    const u = await makeUser();
    const other = await makeUser();
    const { job } = await addJob(u, { title: "Product Manager", company: "Example Fintech", description: "x" });
    const { job: second } = await addJob(u, { title: "Group PM", company: "Example Fintech", description: "x" });
    const priya = await saveContact(u, { name: "Priya Nair" });
    const sam = await saveContact(u, { name: "Sam Recruiter" });
    const today = todayInIndia();
    // New on the job: added as a referrer, asked today.
    await markAsked(u, job.id, priya);
    // Already on the job as a recruiter: becomes a referrer, asked.
    await addPerson(u, second.id, "recruiter", { contactId: sam });
    await markAsked(u, second.id, sam);
    expect((await referralAsks(u)).map(({ contactId, jobId, status, on }) => [contactId, jobId, status, on]).sort())
      .toEqual([[priya, job.id, "asked", today], [sam, second.id, "asked", today]].sort());
    // Someone who agreed stays agreed when asked again; only the date moves.
    const appId = (await u.supabase.from("applications").select("id").eq("job_id", job.id).single()).data!.id;
    const link = (await listPeople(u, appId))[0];
    await updatePerson(u, link.id, { role: "referrer", referral_status: "agreed", last_contacted_on: "2026-12-01" });
    await markAsked(u, job.id, priya);
    expect((await listPeople(u, appId)).map((p) => [p.referral_status, p.last_contacted_on])).toEqual([["agreed", today]]);
    // Only the candidate's own jobs and contacts.
    await expect(markAsked(other, job.id, priya)).rejects.toThrow(/Job not found/);
    await expect(markAsked(u, job.id, "not-an-id")).rejects.toBeInstanceOf(UserError);
    expect(await referralAsks(other)).toEqual([]);
  });
});

describe("B1 tasks", () => {
  it("adds, edits, finishes once, reopens and deletes tasks, tied to a job and a contact", async () => {
    const u = await makeUser();
    const { job, application } = await addJob(u, { title: "PM", company: "Acme", description: "x" });
    const priya = await saveContact(u, { name: "Priya Nair" });
    await expect(addTask(u, { title: "" })).rejects.toThrow(/Say what to do/);
    await expect(addTask(u, { title: "x", due_on: "2026-02-30" })).rejects.toThrow(/real date/);
    await addTask(u, { title: "Undated" });
    await addTask(u, { title: "Ask Priya for a referral", due_on: "2026-12-14", jobId: job.id, contactId: priya });
    await addTask(u, { title: "Send thank-you", due_on: "2026-12-10", jobId: job.id });
    let open = await openTasks(u);
    expect(open.map((t) => t.title)).toEqual(["Send thank-you", "Ask Priya for a referral", "Undated"]);
    expect(open[1]).toMatchObject({ job: { id: job.id, title: "PM" }, contact: { id: priya, name: "Priya Nair" } });
    expect((await openTasks(u, { applicationId: application.id })).map((t) => t.title)).toEqual(["Send thank-you", "Ask Priya for a referral"]);
    expect((await getContact(u, priya))!.tasks.map((t) => t.title)).toEqual(["Ask Priya for a referral"]);
    await updateTask(u, open[2].id, { title: "Update CV", due_on: "" });
    await setTaskDone(u, open[0].id, true);
    const first = (await doneTasks(u)).rows[0].done_at;
    await setTaskDone(u, open[0].id, true);
    expect((await doneTasks(u)).rows[0].done_at).toBe(first);
    await setTaskDone(u, open[0].id, false);
    expect((await doneTasks(u)).rows).toEqual([]);
    open = await openTasks(u);
    expect(open.map((t) => t.title)).toContain("Update CV");
    // Deleting the contact keeps the task, without the name.
    await deleteContact(u, priya);
    expect((await openTasks(u)).find((t) => t.title.startsWith("Ask"))!.contact).toBeNull();
    await deleteTask(u, open[2].id);
    // Deleting the job deletes its tasks and people.
    await deleteJob(u, job.id);
    expect((await openTasks(u)).map((t) => t.title)).toEqual([]);
  });

  it("caps open tasks at 500, pages finished ones, and blocks reopening past the cap", async () => {
    const u = await makeUser();
    const at = new Date().toISOString();
    await admin.from("tasks").insert(Array.from({ length: 120 }, (_, i) => ({ user_id: u.userId, title: `Done ${i}`, done_at: at })));
    const seen = new Set<string>();
    let page = await doneTasks(u);
    for (;;) {
      page.rows.forEach((r) => seen.add(r.id));
      if (!page.older) break;
      page = await doneTasks(u, page.older, "older");
    }
    expect(seen.size).toBe(120);
    await admin.from("tasks").insert(Array.from({ length: 500 }, (_, i) => ({ user_id: u.userId, title: `Open ${i}` })));
    expect(await openTasks(u)).toHaveLength(500);
    await expect(addTask(u, { title: "One more" })).rejects.toThrow(/500 open tasks/);
    const reopen = await u.supabase.from("tasks").update({ done_at: null }).eq("id", [...seen][0]);
    expect(reopen.error?.message).toMatch(/open task limit/);
  });
});

describe("B1 privacy and account", () => {
  it("keeps contacts, people and tasks private", async () => {
    const A = await makeUser();
    const B = await makeUser();
    const { job, application } = await addJob(A, { title: "PM", company: "Acme", description: "x" });
    const priya = await saveContact(A, { name: "Priya Nair", email: "priya.n@example.com" });
    await addPerson(A, job.id, "referrer", { contactId: priya });
    await addTask(A, { title: "Secret", jobId: job.id, contactId: priya });
    for (const t of ["contacts", "application_contacts", "tasks"]) expect((await B.supabase.from(t).select("*")).data).toEqual([]);
    expect(await getContact(B, priya)).toBeNull();
    await expect(addPerson(B, job.id, "other", { contactId: priya })).rejects.toThrow(/Job not found/);
    const { job: bJob, application: bApp } = await addJob(B, { title: "B's job", company: "Acme", description: "x" });
    // B cannot put A's contact on B's job, or attach a task to A's job or contact.
    expect((await B.supabase.from("application_contacts").insert({ user_id: B.userId, application_id: bApp.id, contact_id: priya })).error).toBeTruthy();
    await expect(addPerson(B, bJob.id, "other", { contactId: priya })).rejects.toThrow(/no longer exists/);
    expect((await B.supabase.from("tasks").insert({ user_id: B.userId, title: "x", application_id: application.id })).error).toBeTruthy();
    expect((await B.supabase.from("tasks").insert({ user_id: B.userId, title: "x", contact_id: priya })).error).toBeTruthy();
    expect((await B.supabase.from("contacts").insert({ user_id: A.userId, name: "Spoof" })).error).toBeTruthy();
    expect((await B.supabase.from("contacts").update({ name: "Hacked" }).eq("id", priya).select()).data).toEqual([]);
    expect((await B.supabase.from("contacts").delete().eq("id", priya).select()).data).toEqual([]);
    const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    for (const t of ["contacts", "application_contacts", "tasks"]) expect((await anon.from(t).select("*")).data ?? []).toEqual([]);
  });

  it("is exported, frozen during deletion, and deleted with the account", async () => {
    const u = await makeUser();
    const { job } = await addJob(u, { title: "PM", company: "Acme", description: "x" });
    const priya = await saveContact(u, { name: "Priya Nair" });
    await addPerson(u, job.id, "referrer", { contactId: priya });
    await addTask(u, { title: "Ask for a referral", contactId: priya });
    const out = await exportAll(u) as unknown as Record<string, unknown[]>;
    expect([out.contacts.length, out.application_contacts.length, out.tasks.length]).toEqual([1, 1, 1]);
    expect((await u.supabase.rpc("begin_account_deletion")).error).toBeNull();
    await expect(saveContact(u, { name: "New" })).rejects.toThrow(/being deleted/);
    await expect(addTask(u, { title: "New" })).rejects.toThrow(/being deleted/);
    await deleteAccount(u);
    for (const t of ["contacts", "application_contacts", "tasks"]) expect((await admin.from(t).select("id").eq("user_id", u.userId)).data).toEqual([]);
  });
});
