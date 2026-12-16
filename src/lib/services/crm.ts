import { z } from "zod";
import { getJobWithApplication } from "./applications";
import { keysetPage } from "./paging";
import { todayInIndia } from "@/lib/dates";
import { companyKey, employerKey, employerSpellings, type AskState, type ContactSource, type Strength } from "@/lib/referrals";
import { isUuid, maybe, must, UserError, type Ctx, type Stage } from "./types";

/**
 * B1: the candidate's contacts, the people on each application, and follow-up tasks.
 * Entered by the candidate, or imported from files they export (referrals.ts). Job Hunter never contacts anyone.
 */

export const CONTACT_ROLES = ["recruiter", "hiring_manager", "referrer", "interviewer", "other"] as const;
export type ContactRole = (typeof CONTACT_ROLES)[number];
export const ROLE_LABEL: Record<ContactRole, string> = { recruiter: "Recruiter", hiring_manager: "Hiring manager", referrer: "Referrer", interviewer: "Interviewer", other: "Other" };
export const REFERRAL_STATUSES = ["not_asked", "asked", "agreed", "referred", "declined"] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];
export const REFERRAL_LABEL: Record<ReferralStatus, string> = { not_asked: "Not asked yet", asked: "Asked", agreed: "Agreed to refer", referred: "Referred me", declined: "Declined" };

/** Enforced by the database (limit_contacts_import). */
/** Contacts a candidate can keep. The database holds a looser limit (5,000) as a backstop. */
export const CONTACTS_MAX = 2000;
export const CONTACTS_PAGE = 50;
export const DONE_PAGE = 50;

export type Contact = {
  id: string; name: string; company: string; title: string; email: string; phone: string; profile_url: string;
  how_we_know: string; notes: string; created_at: string; updated_at: string;
  source: ContactSource; relationship_strength: Strength;
};
export type Person = {
  id: string; role: ContactRole; referral_status: ReferralStatus | null; last_contacted_on: string | null;
  contact: Pick<Contact, "id" | "name" | "company" | "title" | "email" | "phone">;
};
export type Task = {
  id: string; title: string; due_on: string | null; done_at: string | null; created_at: string;
  application_id: string | null; contact_id: string | null;
  job: { id: string; title: string; company: string } | null;
  contact: { id: string; name: string } | null;
};

function dbError(what: string, message: string): never {
  if (message.includes("contact limit reached")) throw new UserError(`You can keep up to ${CONTACTS_MAX.toLocaleString("en-IN")} contacts. Delete one to add another.`);
  if (message.includes("open task limit reached")) throw new UserError("You have 500 open tasks. Finish or delete some to add more.");
  if (message.includes("task limit reached")) throw new UserError("You have 5,000 tasks. Delete some finished ones to add more.");
  if (message.includes("application_contacts_application_id_contact_id_key")) throw new UserError("That person is already on this job.");
  if (message.includes("not owned by user")) throw new UserError("That job or contact no longer exists.");
  throw new Error(`${what}: ${message}`);
}

const blankable = (max: number, msg?: string) => z.string().trim().max(max, msg);
const contactInput = z.object({
  name: z.string().trim().min(1, "Add a name.").max(200),
  company: blankable(200),
  title: blankable(200),
  email: blankable(320).refine((v) => v === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "That email address doesn't look right."),
  phone: blankable(50),
  profile_url: blankable(500).refine((v) => v === "" || /^https:\/\/[^\s]+$/.test(v), "Profile links must start with https://"),
  how_we_know: blankable(500),
  notes: blankable(5000, "Keep notes under 5,000 characters."),
  // Left out by forms that do not ask, so an edit there keeps what was chosen.
  relationship_strength: z.coerce.number().int().min(1).max(3).optional(),
});
export type ContactInput = z.input<typeof contactInput>;

function parseContact(input: Partial<ContactInput>) {
  const parsed = contactInput.safeParse({ company: "", title: "", email: "", phone: "", profile_url: "", how_we_know: "", notes: "", ...input });
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  return parsed.data;
}

const cleanTerm = (q: unknown) => (typeof q === "string" ? q : "").replace(/[^\p{L}\p{N} @+.&'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);

// ---------- contacts ----------

/** Contacts, most recently added first, 50 a page. Search matches name, company, title or email. `noCompany` keeps only those still without one. */
export async function listContacts(ctx: Ctx, q?: string, cursor?: string, dir?: string, noCompany = false) {
  const term = cleanTerm(q);
  const search = term ? ["name", "company", "title", "email"].map((c) => `${c}.ilike.${JSON.stringify(`%${term}%`)}`).join(",") : null;
  return keysetPage<Contact>("created_at", CONTACTS_PAGE, cursor, dir, ({ or, ascending, limit }) => {
    let query = ctx.supabase.from("contacts").select("*").eq("user_id", ctx.userId);
    if (noCompany) query = query.eq("company", "");
    if (or && search) query = query.or(`and(or(${or}),or(${search}))`);
    else if (or || search) query = query.or((or ?? search)!);
    return query.order("created_at", { ascending }).order("id", { ascending }).limit(limit);
  }, "list contacts");
}

/** The most names a picker offers. */
export const OPTIONS_MAX = 1000;

/** Names for the "add someone you know" picker on a job page: people at that company first, then the rest by name, at most OPTIONS_MAX. */
export async function contactOptions(ctx: Ctx, company = "") {
  const names = () => ctx.supabase.from("contacts").select("id, name, company").eq("user_id", ctx.userId).order("name").order("id").limit(OPTIONS_MAX);
  const key = employerKey(companyKey(company));
  const [there, all] = await Promise.all([key ? names().in("company_normalized", employerSpellings(key)) : { data: [], error: null }, names()]);
  type Option = Pick<Contact, "id" | "name" | "company">;
  const rows = [...must(there, "contact options"), ...must(all, "contact options")] as Option[];
  return [...new Map(rows.map((r) => [r.id, r])).values()].slice(0, OPTIONS_MAX);
}

export async function getContact(ctx: Ctx, id: string) {
  if (!isUuid(id)) return null;
  const contact = maybe(await ctx.supabase.from("contacts").select("*").eq("id", id).eq("user_id", ctx.userId).maybeSingle(), "load contact") as Contact | null;
  if (!contact) return null;
  const [links, tasks] = await Promise.all([
    ctx.supabase.from("application_contacts").select("id, role, referral_status, last_contacted_on, applications(id, stage, jobs(id, title, company))")
      .eq("contact_id", id).eq("user_id", ctx.userId).order("created_at", { ascending: false }).limit(200),
    ctx.supabase.from("tasks").select(TASK_COLUMNS).eq("contact_id", id).eq("user_id", ctx.userId).is("done_at", null).order("due_on", { nullsFirst: false }).order("id").limit(500),
  ]);
  if (links.error) throw new Error("load contact jobs: " + links.error.message);
  if (tasks.error) throw new Error("load contact tasks: " + tasks.error.message);
  type LinkRow = { id: string; role: ContactRole; referral_status: ReferralStatus | null; last_contacted_on: string | null; applications: { id: string; stage: Stage; jobs: { id: string; title: string; company: string } } };
  const jobs = (links.data as unknown as LinkRow[]).map((l) => ({ id: l.id, role: l.role, referral_status: l.referral_status, last_contacted_on: l.last_contacted_on, stage: l.applications.stage, job: l.applications.jobs }));
  return { contact, jobs, tasks: (tasks.data ?? []).map(toTask) };
}

export async function saveContact(ctx: Ctx, input: Partial<ContactInput>, id?: string): Promise<string> {
  const v = parseContact(input);
  if (id) {
    if (!isUuid(id)) throw new UserError("That contact no longer exists.");
    const res = await ctx.supabase.from("contacts").update(v).eq("id", id).eq("user_id", ctx.userId).select("id");
    if (res.error) dbError("update contact", res.error.message);
    if (!res.data?.length) throw new UserError("That contact no longer exists.");
    return id;
  }
  const have = await ctx.supabase.from("contacts").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId);
  if (have.error) throw new Error("count contacts: " + have.error.message);
  if ((have.count ?? 0) >= CONTACTS_MAX) dbError("add contact", "contact limit reached");
  const res = await ctx.supabase.from("contacts").insert({ user_id: ctx.userId, ...v }).select("id").single();
  if (res.error) dbError("add contact", res.error.message);
  return res.data.id as string;
}

/** Deletes the contact and takes them off every job. Their tasks stay, without the name. */
export async function deleteContact(ctx: Ctx, id: string) {
  if (!isUuid(id)) throw new UserError("That contact no longer exists.");
  const res = await ctx.supabase.from("contacts").delete().eq("id", id).eq("user_id", ctx.userId);
  if (res.error) dbError("delete contact", res.error.message);
}

// ---------- people on an application ----------

export async function listPeople(ctx: Ctx, applicationId: string): Promise<Person[]> {
  const res = await ctx.supabase.from("application_contacts").select("id, role, referral_status, last_contacted_on, contacts(id, name, company, title, email, phone)")
    .eq("application_id", applicationId).eq("user_id", ctx.userId).order("created_at").order("id").limit(200);
  if (res.error) throw new Error("load people: " + res.error.message);
  type Row = Omit<Person, "contact"> & { contacts: Person["contact"] };
  return (res.data as unknown as Row[]).map(({ contacts, ...rest }) => ({ ...rest, contact: contacts }));
}

async function applicationFor(ctx: Ctx, jobId: string) {
  const found = await getJobWithApplication(ctx, jobId);
  if (!found?.application) throw new UserError("Job not found.");
  return found.application;
}

function parseRole(role: unknown): ContactRole {
  if (!(CONTACT_ROLES as readonly unknown[]).includes(role)) throw new UserError("Choose how they're involved.");
  return role as ContactRole;
}

/** Put a person on a job: an existing contact by id, or a new contact made from `input`. */
export async function addPerson(ctx: Ctx, jobId: string, role: unknown, from: { contactId: string } | { input: Partial<ContactInput> }) {
  const r = parseRole(role);
  const app = await applicationFor(ctx, jobId);
  let contactId: string;
  if ("contactId" in from) {
    if (!isUuid(from.contactId)) throw new UserError("Choose someone from your contacts.");
    contactId = from.contactId;
  } else {
    contactId = await saveContact(ctx, from.input);
  }
  const res = await ctx.supabase.from("application_contacts").insert({
    user_id: ctx.userId, application_id: app.id, contact_id: contactId, role: r, referral_status: r === "referrer" ? "not_asked" : null,
  });
  if (res.error) dbError("add person", res.error.message);
}

/**
 * The candidate sent a referral request: the person goes on the job as a referrer, marked Asked and
 * last in touch today. Someone who already agreed or referred keeps that status; only the date moves.
 */
export async function markAsked(ctx: Ctx, jobId: string, contactId: string) {
  if (!isUuid(contactId)) throw new UserError("Choose someone from your contacts.");
  const app = await applicationFor(ctx, jobId);
  const today = todayInIndia();
  const existing = await ctx.supabase.from("application_contacts").select("id, referral_status")
    .eq("user_id", ctx.userId).eq("application_id", app.id).eq("contact_id", contactId).maybeSingle();
  if (existing.error) dbError("read person", existing.error.message);
  const kept = existing.data?.referral_status === "agreed" || existing.data?.referral_status === "referred";
  const res = existing.data
    ? await ctx.supabase.from("application_contacts").update(kept ? { last_contacted_on: today } : { role: "referrer", referral_status: "asked", last_contacted_on: today })
      .eq("id", existing.data.id).eq("user_id", ctx.userId)
    : await ctx.supabase.from("application_contacts").insert({ user_id: ctx.userId, application_id: app.id, contact_id: contactId, role: "referrer", referral_status: "asked", last_contacted_on: today });
  if (res.error) dbError("mark asked", res.error.message);
}

/** Every referrer on the candidate's jobs and where each request stands, for Referrals. */
export async function referralAsks(ctx: Ctx): Promise<AskState[]> {
  const res = await ctx.supabase.from("application_contacts").select("contact_id, referral_status, last_contacted_on, applications!inner(job_id)")
    .eq("user_id", ctx.userId).eq("role", "referrer").limit(2000);
  if (res.error) dbError("load referral asks", res.error.message);
  type Row = { contact_id: string; referral_status: ReferralStatus | null; last_contacted_on: string | null; applications: { job_id: string } };
  return (res.data as unknown as Row[]).map((r) => ({ contactId: r.contact_id, jobId: r.applications.job_id, status: r.referral_status ?? "not_asked", on: r.last_contacted_on }));
}

const dateInput = z.union([z.literal(""), z.iso.date("Use a real date.")]);

export async function updatePerson(ctx: Ctx, linkId: string, input: { role: unknown; referral_status?: unknown; last_contacted_on?: unknown }) {
  if (!isUuid(linkId)) throw new UserError("That person is no longer on this job.");
  const role = parseRole(input.role);
  let referral: ReferralStatus | null = null;
  if (role === "referrer") {
    referral = (REFERRAL_STATUSES as readonly unknown[]).includes(input.referral_status) ? input.referral_status as ReferralStatus : "not_asked";
  }
  const d = dateInput.safeParse(input.last_contacted_on ?? "");
  if (!d.success) throw new UserError("Use a real date for when you were last in touch.");
  if (d.data && d.data > new Date().toISOString().slice(0, 10)) throw new UserError("Last in touch can't be in the future.");
  const res = await ctx.supabase.from("application_contacts").update({ role, referral_status: referral, last_contacted_on: d.data || null })
    .eq("id", linkId).eq("user_id", ctx.userId).select("id");
  if (res.error) dbError("update person", res.error.message);
  if (!res.data?.length) throw new UserError("That person is no longer on this job.");
}

/** Takes the person off this job only. The contact stays. */
export async function removePerson(ctx: Ctx, linkId: string) {
  if (!isUuid(linkId)) throw new UserError("That person is no longer on this job.");
  const res = await ctx.supabase.from("application_contacts").delete().eq("id", linkId).eq("user_id", ctx.userId);
  if (res.error) dbError("remove person", res.error.message);
}

// ---------- tasks ----------

const TASK_COLUMNS = "id, title, due_on, done_at, created_at, application_id, contact_id, applications(jobs(id, title, company)), contacts(id, name)";
type TaskRow = Omit<Task, "job" | "contact"> & { applications: { jobs: Task["job"] } | null; contacts: Task["contact"] };
const toTask = (r: unknown): Task => {
  const { applications, contacts, ...rest } = r as TaskRow;
  return { ...rest, job: applications?.jobs ?? null, contact: contacts ?? null };
};

/** Every open task (at most 500, by the database limit), soonest due first; undated last. */
export async function openTasks(ctx: Ctx, scope: { applicationId?: string } = {}): Promise<Task[]> {
  let q = ctx.supabase.from("tasks").select(TASK_COLUMNS).eq("user_id", ctx.userId).is("done_at", null);
  if (scope.applicationId) q = q.eq("application_id", scope.applicationId);
  const res = await q.order("due_on", { ascending: true, nullsFirst: false }).order("created_at").order("id").limit(500);
  if (res.error) throw new Error("load tasks: " + res.error.message);
  return (res.data ?? []).map(toTask);
}

/** How many tasks are open, for the Tasks tab. */
export async function countOpenTasks(ctx: Ctx): Promise<number> {
  const res = await ctx.supabase.from("tasks").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).is("done_at", null);
  if (res.error) throw new Error("count tasks: " + res.error.message);
  return res.count ?? 0;
}

/** Finished tasks, most recently finished first, 50 a page. */
export async function doneTasks(ctx: Ctx, cursor?: string, dir?: string) {
  const page = await keysetPage<TaskRow & { done_at: string }>("done_at", DONE_PAGE, cursor, dir, ({ or, ascending, limit }) => {
    let q = ctx.supabase.from("tasks").select(TASK_COLUMNS).eq("user_id", ctx.userId).not("done_at", "is", null);
    if (or) q = q.or(or);
    return q.order("done_at", { ascending }).order("id", { ascending }).limit(limit) as unknown as PromiseLike<{ data: (TaskRow & { done_at: string })[] | null; error: { message: string } | null }>;
  }, "load finished tasks");
  return { ...page, rows: page.rows.map(toTask) };
}

export type TaskGroup = "overdue" | "today" | "week" | "later" | "undated";
export const GROUP_LABEL: Record<TaskGroup, string> = { overdue: "Overdue", today: "Today", week: "Next 7 days", later: "Later", undated: "No date" };

/** Which group an open task falls in, given today's date (YYYY-MM-DD) in the candidate's time zone. */
export function taskGroup(due: string | null, today: string): TaskGroup {
  if (!due) return "undated";
  if (due < today) return "overdue";
  if (due === today) return "today";
  const week = new Date(`${today}T00:00:00Z`);
  week.setUTCDate(week.getUTCDate() + 7);
  return due <= week.toISOString().slice(0, 10) ? "week" : "later";
}

const taskInput = z.object({
  title: z.string().trim().min(1, "Say what to do.").max(300, "Keep the task under 300 characters."),
  due_on: dateInput,
});

export async function addTask(ctx: Ctx, input: { title: unknown; due_on?: unknown; jobId?: string; contactId?: string }) {
  const parsed = taskInput.safeParse({ title: input.title, due_on: input.due_on ?? "" });
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const applicationId = input.jobId ? (await applicationFor(ctx, input.jobId)).id : null;
  if (input.contactId && !isUuid(input.contactId)) throw new UserError("That contact no longer exists.");
  const res = await ctx.supabase.from("tasks").insert({
    user_id: ctx.userId, title: parsed.data.title, due_on: parsed.data.due_on || null, application_id: applicationId, contact_id: input.contactId || null,
  });
  if (res.error) dbError("add task", res.error.message);
}

export async function updateTask(ctx: Ctx, id: string, input: { title: unknown; due_on?: unknown }) {
  if (!isUuid(id)) throw new UserError("That task no longer exists.");
  const parsed = taskInput.safeParse({ title: input.title, due_on: input.due_on ?? "" });
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const res = await ctx.supabase.from("tasks").update({ title: parsed.data.title, due_on: parsed.data.due_on || null }).eq("id", id).eq("user_id", ctx.userId).select("id");
  if (res.error) dbError("update task", res.error.message);
  if (!res.data?.length) throw new UserError("That task no longer exists.");
}

export async function setTaskDone(ctx: Ctx, id: string, done: boolean) {
  if (!isUuid(id)) throw new UserError("That task no longer exists.");
  // Only change tasks that are not already in that state, so a repeated click keeps the first finish time.
  let q = ctx.supabase.from("tasks").update({ done_at: done ? new Date().toISOString() : null }).eq("id", id).eq("user_id", ctx.userId);
  q = done ? q.is("done_at", null) : q.not("done_at", "is", null);
  const res = await q.select("id");
  if (res.error) dbError("finish task", res.error.message);
}

export async function deleteTask(ctx: Ctx, id: string) {
  if (!isUuid(id)) throw new UserError("That task no longer exists.");
  const res = await ctx.supabase.from("tasks").delete().eq("id", id).eq("user_id", ctx.userId);
  if (res.error) dbError("delete task", res.error.message);
}
