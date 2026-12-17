import { trackEvent } from "@/lib/analytics-server";
import { z } from "zod";
import {
  companyKey, employerKey, employerSpellings, groupTargets, matchPaths, planImport, roleIdFrom, toStrength,
  type CompanyPath, type ExistingContact, type GraphContact, type ImportRow, type ImportSource, type TargetCompany, type TargetRole,
} from "@/lib/referrals";
import { CONTACTS_MAX } from "./crm";
import { isUuid, STAGE_LABEL, UserError, type Ctx, type Stage } from "./types";

// The readers and the matcher work without a database, so the browser can use them too.
export * from "@/lib/referrals";

/** People sent in one go; a bigger file is sent in parts. */
export const IMPORT_CHUNK = 1000;
const PAGE = 1000; // the API's own cap on rows
/** Company names asked for at a time, so the address stays short. */
const KEYS = 50;

const IMPORTS = ["linkedin_csv", "google_contacts", "vcf"] as const;
const parseSource = (s: unknown): ImportSource => {
  if (!(IMPORTS as readonly unknown[]).includes(s)) throw new UserError("Choose a LinkedIn, Google Contacts or vCard file.");
  return s as ImportSource;
};

const text = (max: number) => z.string().trim().max(max);
const importRow = z.object({
  name: text(200).min(1), company: text(200), title: text(200),
  email: text(320).refine((v) => v === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)),
  profile_url: text(500).refine((v) => v === "" || /^https:\/\/\S+$/.test(v)),
});

/** Every row of a read, past the API's cap. */
async function readAll<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw new Error(`${what}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < PAGE) return out;
  }
}

export type ImportResult = {
  added: number;
  /** People already there who gained a company, title, email or link. */
  filled: number;
  unchanged: number;
  /** Left out because the contact list is full. */
  noRoom: number;
};

/** Save people read from a file, in the order given, skipping those already there. */
export async function importContacts(ctx: Ctx, source: unknown, input: unknown): Promise<ImportResult> {
  const from = parseSource(source);
  const parsed = z.array(importRow).min(1).max(IMPORT_CHUNK).safeParse(input);
  if (!parsed.success) throw new UserError("Some of these contacts could not be read. Choose the file again.");
  const rows: ImportRow[] = parsed.data;
  const existing = await readAll<ExistingContact>((a, b) => ctx.supabase.from("contacts").select("id, name, company, title, email, profile_url")
    .eq("user_id", ctx.userId).order("id").range(a, b), "load contacts");
  const plan = planImport(existing, rows);
  const add = plan.add.slice(0, Math.max(0, CONTACTS_MAX - existing.length));
  const noRoom = plan.add.length - add.length;
  if (add.length + plan.fill.length === 0) return { added: 0, filled: 0, unchanged: plan.unchanged, noRoom };
  const res = await ctx.supabase.rpc("import_contacts", { p_source: from, p_new: add, p_fill: plan.fill });
  if (res.error?.message.includes("contact limit reached")) throw new UserError(`You can keep up to ${CONTACTS_MAX.toLocaleString("en-IN")} contacts. Delete some to import more.`);
  if (res.error) throw new Error("import contacts: " + res.error.message);
  const saved = res.data as { added: number; filled: number };
  await trackEvent(ctx.userId, "referral_imported", { source: from, added: saved.added });
  return { ...saved, unchanged: plan.unchanged + add.length - saved.added, noRoom };
}

/** How many of these people are not in the list yet, and how many more the list has room for. Saves nothing. */
export async function countNew(ctx: Ctx, input: unknown): Promise<{ new: number; room: number; newAt: number[] }> {
  const parsed = z.array(importRow).max(IMPORT_CHUNK).safeParse(input);
  if (!parsed.success) throw new UserError("Some of these contacts could not be read. Choose the file again.");
  const existing = await readAll<ExistingContact>((a, b) => ctx.supabase.from("contacts").select("id, name, company, title, email, profile_url")
    .eq("user_id", ctx.userId).order("id").range(a, b), "load contacts");
  const add = planImport(existing, parsed.data).add;
  // Where the new people are in what was sent, so the offer can name their companies.
  const left = new Map<string, number[]>();
  parsed.data.forEach((r, i) => { const k = `${r.name}\u0000${r.profile_url}`; left.set(k, [...(left.get(k) ?? []), i]); });
  const newAt = add.map((r) => left.get(`${r.name}\u0000${r.profile_url}`)?.shift()).filter((i): i is number => i !== undefined);
  return { new: add.length, room: Math.max(0, CONTACTS_MAX - existing.length), newAt };
}

/** Take back an import. People on a job, with a task, or with notes stay. Returns how many were removed. */
export async function removeImported(ctx: Ctx, source: unknown): Promise<number> {
  const res = await ctx.supabase.rpc("remove_imported_contacts", { p_source: parseSource(source) });
  if (res.error) throw new Error("remove imported contacts: " + res.error.message);
  return res.data as number;
}

/** Set the company, how well the candidate knows them, or both, for several contacts at once. */
export async function tagContacts(ctx: Ctx, ids: string[], input: { company: string; strength: string }): Promise<number> {
  const valid = [...new Set(ids)].filter(isUuid).slice(0, 100);
  if (valid.length === 0) throw new UserError("Tick at least one person.");
  const company = input.company.trim();
  if (company.length > 200) throw new UserError("Keep the company under 200 characters.");
  const strength = /^[123]$/.test(input.strength) ? Number(input.strength) : null;
  if (!company && strength === null) throw new UserError("Add a company, or choose how well you know them.");
  const res = await ctx.supabase.from("contacts").update({ ...(company ? { company } : {}), ...(strength ? { relationship_strength: strength } : {}) })
    .in("id", valid).eq("user_id", ctx.userId).select("id");
  if (res.error) throw new Error("tag contacts: " + res.error.message);
  return res.data.length;
}

/** How many contacts there are, by where they came from, and how many still have no company. */
export async function contactCounts(ctx: Ctx) {
  const count = async (column?: string, value?: string) => {
    let q = ctx.supabase.from("contacts").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId);
    if (column) q = q.eq(column, value!);
    const res = await q;
    if (res.error) throw new Error("count contacts: " + res.error.message);
    return res.count ?? 0;
  };
  const [total, noCompany, linkedin_csv, google_contacts, vcf] = await Promise.all([count(), count("company", ""), ...IMPORTS.map((s) => count("source", s))]);
  return { total, noCompany, imported: { linkedin_csv, google_contacts, vcf } as Record<ImportSource, number> };
}

// ---------- the graph ----------

/** Stages where a referral still helps. After an interview starts, it is too late for one. */
export const ASKING: Stage[] = ["preparing", "applied", "saved"];

type AppRow = { stage: Stage; job: { id: string; title: string; company: string; location: string | null; source_url: string | null } };
type FoundRow = { title: string; company: string; location: string | null; url: string; match_level: "meets" | "partly"; saved_job_id: string | null };

/**
 * The companies the candidate is looking at: their own jobs in Saved, Ready or Applied, and open
 * postings that fit the approved profile wholly or partly (the same ones Hunt lists).
 */
export async function targetCompanies(ctx: Ctx, profileVersionId: string | null): Promise<TargetCompany[]> {
  const [apps, found] = await Promise.all([
    readAll<AppRow>((a, b) => ctx.supabase.from("applications").select("stage, job:jobs!inner(id, title, company, location, source_url)")
      .eq("user_id", ctx.userId).in("stage", ASKING).order("updated_at", { ascending: false }).order("id").range(a, b), "load applications"),
    profileVersionId
      ? readAll<FoundRow>((a, b) => ctx.supabase.from("found_jobs").select("title, company, location, url, match_level, saved_job_id")
        .eq("user_id", ctx.userId).is("dismissed_at", null).is("gone_at", null).is("saved_job_id", null)
        .eq("match_profile_version", profileVersionId).in("match_level", ["meets", "partly"])
        .order("first_seen_at", { ascending: false }).order("id").range(a, b), "load matches")
      : [],
  ]);
  const link = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);
  return groupTargets([
    ...apps.map(({ stage, job }): TargetRole & { company: string } => ({
      company: job.company, title: job.title, location: job.location, url: link(job.source_url), roleId: roleIdFrom(job.source_url), jobId: job.id,
      status: STAGE_LABEL[stage], rank: ASKING.indexOf(stage),
    })),
    ...found.map((f): TargetRole & { company: string } => ({
      company: f.company, title: f.title, location: f.location, url: link(f.url), roleId: roleIdFrom(f.url), jobId: null,
      status: f.match_level === "meets" ? "Fits" : "Partly fits", rank: f.match_level === "meets" ? 3 : 4,
    })),
  ]);
}

/** Those companies with the contacts who work there, the warmest way in first. */
export async function referralPaths(ctx: Ctx, targets: TargetCompany[]): Promise<CompanyPath[]> {
  type Row = Omit<GraphContact, "strength"> & { relationship_strength: number };
  const reads: Promise<Row[]>[] = [];
  for (let i = 0; i < targets.length; i += KEYS) {
    const spellings = targets.slice(i, i + KEYS).flatMap((t) => employerSpellings(t.key));
    reads.push(readAll<Row>((a, b) => ctx.supabase.from("contacts").select("id, name, title, company, email, profile_url, how_we_know, relationship_strength")
      .eq("user_id", ctx.userId).in("company_normalized", spellings).order("id").range(a, b), "load contacts at companies"));
  }
  const rows = (await Promise.all(reads)).flat();
  return matchPaths(targets, rows.map(({ relationship_strength, ...c }) => ({ ...c, strength: toStrength(relationship_strength) })));
}

/** The people the candidate knows at each of these companies, by employer key. Only a convenience: if they cannot be read, the page shows without them. */
export async function contactsAt(ctx: Ctx, companies: string[]): Promise<Map<string, GraphContact[]>> {
  const keys = [...new Set(companies.map((c) => employerKey(companyKey(c))).filter(Boolean))];
  const paths = await referralPaths(ctx, keys.map((key) => ({ key, name: key, roles: [] }))).catch((e) => {
    console.error("[contacts beside jobs]", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return [];
  });
  return new Map(paths.filter((p) => p.contacts.length > 0).map((p) => [p.key, p.contacts]));
}

/** The company a link asks for, as its key. */
export const companyParam = (v: unknown) => (typeof v === "string" ? employerKey(companyKey(v)).slice(0, 200) : "");
