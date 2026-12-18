import type { AskFact, CheckFact, ReferralFacts } from "@/lib/assistant";
import { CHECK_IN_DAYS } from "@/lib/assistant";
import { todayInIndia } from "@/lib/dates";
import { companyKey, employerKey, roleIdFrom, toStrength, type GraphContact } from "@/lib/referrals";
import type { BoardCard } from "./applications";
import { CONTACT_ROLES, markAsked, REFERRAL_STATUSES } from "./crm";
import { referralPaths } from "./referrals";
import { isUuid, UserError, type Ctx } from "./types";

const failed = (what: string, e: { message: string }) => new Error(`${what}: ${e.message}`);
const link = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);
type ContactRow = Omit<GraphContact, "strength"> & { relationship_strength: number };
const toContact = ({ relationship_strength, ...c }: ContactRow): GraphContact => ({ ...c, strength: toStrength(relationship_strength) });
const CONTACT_COLUMNS = "id, name, title, company, email, profile_url, how_we_know, relationship_strength";

/**
 * What the referral rows need, for the board's active cards, in a few reads: the people on each
 * card, who the candidate knows at the employers of cards not yet applied for, and who was asked a
 * week or more ago.
 */
export async function referralFacts(ctx: Ctx, cards: BoardCard[], now = new Date()): Promise<ReferralFacts> {
  if (cards.length === 0) return { asks: [], checks: [] };
  const early = cards.filter((c) => c.stage === "saved" || c.stage === "preparing");
  const [people, jobs, paths] = await Promise.all([
    ctx.supabase.from("application_contacts").select("id, application_id, contact_id, role, referral_status, last_contacted_on")
      .eq("user_id", ctx.userId).in("application_id", cards.map((c) => c.id)).limit(2000),
    ctx.supabase.from("jobs").select("id, source_url").eq("user_id", ctx.userId).in("id", cards.map((c) => c.job.id)).limit(1000),
    early.length > 0 ? referralPaths(ctx, [...new Set(early.map((c) => employerKey(companyKey(c.job.company))).filter(Boolean))].map((key) => ({ key, name: key, roles: [] }))) : [],
  ]);
  if (people.error) throw failed("load people", people.error);
  if (jobs.error) throw failed("load job links", jobs.error);
  const url = new Map((jobs.data ?? []).map((j) => [j.id as string, j.source_url as string | null]));
  const roleOf = (c: BoardCard) => ({ id: c.job.id, title: c.job.title, company: c.job.company, url: link(url.get(c.job.id) ?? null), roleId: roleIdFrom(url.get(c.job.id) ?? null) });
  const known = new Map(paths.map((p) => [p.key, p.contacts]));
  const on = new Map<string, { contactId: string; status: string | null }[]>();
  for (const p of people.data ?? []) on.set(p.application_id, [...(on.get(p.application_id) ?? []), { contactId: p.contact_id, status: p.referral_status }]);
  const asks: AskFact[] = early.map((c) => ({
    applicationId: c.id, stage: c.stage, job: roleOf(c),
    known: known.get(employerKey(companyKey(c.job.company))) ?? [], people: on.get(c.id) ?? [],
  }));

  const cutoff = new Date(Date.parse(`${todayInIndia(now)}T00:00:00Z`) - CHECK_IN_DAYS * 864e5).toISOString().slice(0, 10);
  const waiting = (people.data ?? []).filter((p) => p.role === "referrer" && p.referral_status === "asked" && p.last_contacted_on && p.last_contacted_on <= cutoff);
  if (waiting.length === 0) return { asks, checks: [] };
  const who = await ctx.supabase.from("contacts").select(CONTACT_COLUMNS).eq("user_id", ctx.userId).in("id", waiting.map((p) => p.contact_id)).limit(1000);
  if (who.error) throw failed("load people asked", who.error);
  const contacts = new Map((who.data as ContactRow[]).map((r) => [r.id, toContact(r)]));
  const card = new Map(cards.map((c) => [c.id, c]));
  const checks = waiting.flatMap((p): CheckFact[] => {
    const contact = contacts.get(p.contact_id), c = card.get(p.application_id);
    return contact && c ? [{ linkId: p.id, applicationId: c.id, job: roleOf(c), contact, on: p.last_contacted_on! }] : [];
  });
  return { asks, checks };
}

/**
 * How a person on a job was before a change from the dashboard, so Undo can put it back:
 * "<link id>.<role or new>.<referral status or none>.<last in touch or none>".
 */
const UNDO = new RegExp(`^([0-9a-f-]{36})\\.(new|${CONTACT_ROLES.join("|")})\\.(none|${REFERRAL_STATUSES.join("|")})\\.(none|\\d{4}-\\d{2}-\\d{2})$`, "i");
export const isReferralUndo = (v: unknown): v is string => typeof v === "string" && UNDO.test(v);
type Link = { id: string; role: string; referral_status: string | null; last_contacted_on: string | null };
const undoOf = (id: string, before: Link | null) =>
  `${id}.${before?.role ?? "new"}.${before?.referral_status ?? "none"}.${before?.last_contacted_on ?? "none"}`;

async function linkOf(ctx: Ctx, where: { id: string } | { jobId: string; contactId: string }): Promise<Link | null> {
  let q = ctx.supabase.from("application_contacts").select("id, role, referral_status, last_contacted_on, applications!inner(job_id)").eq("user_id", ctx.userId);
  q = "id" in where ? q.eq("id", where.id) : q.eq("applications.job_id", where.jobId).eq("contact_id", where.contactId);
  const res = await q.maybeSingle();
  if (res.error) throw failed("read person", res.error);
  return res.data ? { id: res.data.id, role: res.data.role, referral_status: res.data.referral_status, last_contacted_on: res.data.last_contacted_on } : null;
}

/** "I've sent it": marks the request sent, as Referrals does. Returns how to undo it. */
export async function sendAsk(ctx: Ctx, jobId: string, contactId: string): Promise<string> {
  if (!isUuid(jobId) || !isUuid(contactId)) throw new UserError("That suggestion no longer exists.");
  const before = await linkOf(ctx, { jobId, contactId });
  await markAsked(ctx, jobId, contactId);
  const after = before ?? await linkOf(ctx, { jobId, contactId });
  if (!after) throw new Error("mark asked: no row");
  return undoOf(after.id, before);
}

/** "I've checked in": today becomes the last time in touch, which starts the week again. Returns how to undo it. */
export async function checkedIn(ctx: Ctx, linkId: string): Promise<string> {
  if (!isUuid(linkId)) throw new UserError("That suggestion no longer exists.");
  const before = await linkOf(ctx, { id: linkId });
  if (!before) throw new UserError("That person is no longer on this job.");
  const res = await ctx.supabase.from("application_contacts").update({ last_contacted_on: todayInIndia() }).eq("id", linkId).eq("user_id", ctx.userId);
  if (res.error) throw failed("record check-in", res.error);
  return undoOf(linkId, before);
}

/** Undo: puts the person back as they were, or takes them off the job if the ask added them. */
export async function undoReferral(ctx: Ctx, token: string) {
  const m = UNDO.exec(token);
  if (!m) throw new UserError("That can no longer be undone.");
  const [, id, role, status, date] = m;
  const res = role === "new"
    ? await ctx.supabase.from("application_contacts").delete().eq("id", id).eq("user_id", ctx.userId).eq("referral_status", "asked")
    : await ctx.supabase.from("application_contacts").update({ role, referral_status: status === "none" ? null : status, last_contacted_on: date === "none" ? null : date })
      .eq("id", id).eq("user_id", ctx.userId);
  if (res.error) throw failed("undo", res.error);
}
