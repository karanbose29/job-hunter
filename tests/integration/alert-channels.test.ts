/**
 * Followed feeds and channels, against LOCAL Supabase only. Feeds come from synthetic text through an
 * injected fetcher; nothing touches a real site.
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Fetcher } from "@/lib/sources/boards";
import { exportAll } from "@/lib/services/account";
import { runBoardChecks } from "@/lib/services/board-checks";
import { approveDraft, getProfileState, saveDraft, startManualDraft, updatePreferences, updateSkills } from "@/lib/services/profile";
import { boardNames, checkSource, followChannel, followFeed, listFound, listSources, recheckChannels, saveFound, watchCompanies } from "@/lib/services/sources";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const SECRET = randomBytes(32).toString("hex");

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
const ALERT = () => `https://www.google.com/alerts/feeds/${Date.now()}/${randomUUID().replace(/\D/g, "")}1`;
const atom = (ids: number[], published = new Date().toISOString()) => `<feed xmlns="http://www.w3.org/2005/Atom"><title>Google Alert</title>${ids.map((n) =>
  `<entry><title type="html">&lt;b&gt;Product Manager&lt;/b&gt; at Example ${n} \u2022 Bengaluru - Wellfound</title><link href="https://www.google.com/url?url=https://wellfound.com/jobs/${n}-pm&amp;ct=ga"/><published>${published}</published><content type="html">Payments and SQL</content></entry>`).join("")}</feed>`;
const text = (body: string, status = 200): Fetcher => async () => new Response(body, { status });
const rewind = (id: string) => admin.from("job_sources").update({ last_checked_at: "2000-01-01T00:00:00Z", created_at: "2000-01-01T00:00:00Z" }).eq("id", id);
async function withProfile(): Promise<U> {
  const u = await makeUser();
  await startManualDraft(u);
  await saveDraft(u, profileDataSchema.parse({ full_name: "Synthetic Candidate", headline: "Product Manager", location: "Bengaluru", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "Product manager for payments, 2018 to 2026" }] }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
  await approveDraft(u);
  return u;
}

beforeAll(async () => {
  const { error } = await admin.from("alert_cron_keys").insert({ key_hash: "\\x" + createHash("sha256").update(SECRET).digest("hex") });
  if (error) throw error;
});

describe("Alert channels", () => {
  it("follow a Google Alert, show its jobs at once, and keep a wrong link out", async () => {
    const u = await withProfile();
    const url = ALERT();
    const r = await followFeed(u, { url, name: "Product Manager, Bengaluru" }, text(atom([1, 2])));
    expect(r).toMatchObject({ google: true, result: { added: 2, gone: 0, listed: 2 } });
    expect(r.source).toMatchObject({ provider: "rss", feed_url: url, company: "Google Alert: Product Manager, Bengaluru" });
    const rows = (await listFound(u, { source: r.source.id })).rows;
    expect(rows.map((f) => f.url).sort()).toEqual(["https://wellfound.com/jobs/1-pm", "https://wellfound.com/jobs/2-pm"]);
    await expect(followFeed(u, { url }, text(atom([])))).rejects.toThrow(/already follow/);
    for (const bad of ["http://example.com/feed", "https://127.0.0.1/feed", "https://www.google.com/alerts?q=x", "https://news.google.com/rss/search?q=x"]) {
      await expect(followFeed(u, { url: bad }, text(atom([1]))), bad).rejects.toThrow();
    }
    await expect(followFeed(u, { url: "https://example.com/page" }, text("<html></html>"))).rejects.toThrow(/not an RSS feed/);
    expect(await listSources(u)).toHaveLength(1);
    // Saving keeps the summary and the link, since a feed has no full description.
    const saved = await saveFound(u, rows[0].id, text("", 500));
    expect(saved).toMatchObject({ created: true, full: false });
    expect(saved.job.description).toContain(`Full description: ${rows[0].url}`);
    expect((await exportAll(u) as unknown as { job_sources: { feed_url: string }[] }).job_sources[0].feed_url).toBe(url);
  });

  it("are private, and the database refuses odd addresses", async () => {
    const u = await makeUser();
    const v = await makeUser();
    const { source } = await followFeed(u, { url: ALERT() }, text(atom([1])));
    expect((await v.supabase.from("job_sources").select("id").eq("id", source.id)).data).toEqual([]);
    const add = (p_provider: string, p_feed_url: string) => u.supabase.rpc("add_feed_source", { p_provider, p_feed_url, p_name: "x" });
    for (const [p, url] of [["rss", "http://example.com/f"], ["rss", "https://a@example.com/f"], ["himalayas", "https://example.com/f"], ["lever", "https://example.com/f"]]) {
      expect((await add(p, url)).error, url).toBeTruthy();
    }
    expect((await anon.rpc("add_feed_source", { p_provider: "rss", p_feed_url: "https://example.com/f", p_name: "x" })).error).toBeTruthy();
    expect((await u.supabase.rpc("add_job_source", { p_provider: "rss", p_board: "x", p_company: "x" })).error).toBeTruthy();
    for (let i = 0; i < 19; i++) expect((await add("rss", `https://example.com/${i}`)).error).toBeNull();
    expect((await add("rss", "https://example.com/over")).error?.message).toMatch(/feed limit/);
  });

  it("are read by the daily check and matched; a job that scrolls off a feed stays until it is old or closed", async () => {
    const u = await withProfile();
    const { source } = await followFeed(u, { url: ALERT() }, text(atom([1])));
    await rewind(source.id);
    const r = await runBoardChecks({ anon, secret: SECRET, fetcher: text(atom([2])), maxBoards: 100, budgetMs: 20_000 });
    expect(r.succeeded).toBeGreaterThanOrEqual(1);
    const open = () => listFound(u, { source: source.id });
    const rows = (await open()).rows;
    expect(rows.map((f) => f.company).sort()).toEqual(["Example 1", "Example 2"]);
    const two = rows.find((f) => f.company === "Example 2")!;
    expect(two.match_level).toBe("meets");
    expect(two.match?.skills).toEqual(["SQL"]);
    await admin.from("found_jobs").update({ published_at: "2026-01-01T00:00:00Z" }).eq("source_id", source.id).eq("company", "Example 1");
    await admin.from("found_jobs").update({ expires_at: "2026-01-01T00:00:00Z" }).eq("id", two.id);
    await rewind(source.id);
    expect(await checkSource(u, source.id, text(atom([3])))).toMatchObject({ added: 1, gone: 2 });
    expect((await open()).rows.map((f) => f.company)).toEqual(["Example 3"]);
  });

  it("follow a ready-made channel for the candidate's roles, and save its full description", async () => {
    const u = await withProfile();
    const job = (slug: string, title: string) => ({ title, companyName: "Example Co", locationRestrictions: ["India"], description: `<p>${"Full text. ".repeat(100)}</p>`, pubDate: Math.floor(Date.now() / 1000), expiryDate: 4e9, applicationLink: `https://himalayas.app/companies/example/jobs/${slug}?utm_source=api`, guid: `https://himalayas.app/companies/example/jobs/${slug}` });
    const fetcher: Fetcher = async (url) => Response.json(url.includes("/api/companies/") ? { job: job("pm", "Product Manager") } : { jobs: url.includes("page=1") ? [job("pm", "Product Manager"), job("hr", "HR Partner")] : [] });
    const { source, result } = await followChannel(u, "india-remote", fetcher);
    expect(result).toMatchObject({ added: 1, listed: 1 });
    const [f] = (await listFound(u, { source: source.id })).rows;
    expect(f.url).toBe("https://himalayas.app/companies/example/jobs/pm?utm_source=api");
    const saved = await saveFound(u, f.id, fetcher);
    expect(saved.full).toBe(true);
    expect(saved.job.description.length).toBeGreaterThan(1000);
    await expect(followChannel(u, "nope", fetcher)).rejects.toThrow(/does not exist/);
  });

  it("look again when the candidate changes their roles on an approved profile", async () => {
    const u = await withProfile();
    const job = (title: string) => ({ title, companyName: "Example Co", locationRestrictions: ["India"], pubDate: Math.floor(Date.now() / 1000), expiryDate: 4e9, applicationLink: `https://himalayas.app/companies/example/jobs/${title.length}`, guid: `https://himalayas.app/companies/example/jobs/${title.length}` });
    const fetcher: Fetcher = async (url) => Response.json({ jobs: url.includes("page=1") ? [job("Product Manager"), job("Operations Director")] : [] });
    const { source, roles } = await followChannel(u, "india-remote", fetcher);
    expect(roles).toBe("Product Manager");
    const before = (await getProfileState(u)).approved!;

    expect(await updatePreferences(u, { desired_roles: " Operations Director " })).toEqual({ changed: true, rolesChanged: true });
    const { draft, approved } = await getProfileState(u);
    expect(draft).toBeNull();
    expect(approved).toMatchObject({ version: before.version + 1, data: before.data, preferences: { ...before.preferences, desired_roles: "Operations Director" } });
    await recheckChannels(u, fetcher); // read less than 10 minutes ago, so left for later
    expect((await listFound(u, { source: source.id })).rows).toHaveLength(1);
    await rewind(source.id);
    await recheckChannels(u, fetcher);
    expect((await listFound(u, { source: source.id })).rows.map((f) => f.title).sort()).toEqual(["Operations Director", "Product Manager"]);

    expect(await updatePreferences(u, { desired_roles: "Operations Director" })).toEqual({ changed: false, rolesChanged: false });
    expect((await getProfileState(u)).approved!.version).toBe(approved!.version);
    await expect(updatePreferences(u, { desired_roles: "x".repeat(601) })).rejects.toThrow(/too long/);
    // Two changes at once: one wins, the other is told, and no draft is left behind.
    const both = await Promise.allSettled([updatePreferences(u, { locations: "Pune" }), updatePreferences(u, { notice_period: "30 days" })]);
    expect(both.some((r) => r.status === "fulfilled")).toBe(true);
    for (const r of both) if (r.status === "rejected") expect(String(r.reason.message)).toMatch(/Reload this page/);
    expect((await getProfileState(u)).draft).toBeNull();
    // An open draft is never overwritten or approved.
    const open = await startManualDraft(u);
    await expect(updatePreferences(u, { locations: "Delhi" })).rejects.toThrow(/draft profile open/);
    expect((await getProfileState(u)).draft?.id).toBe(open.id);
  });

  it("keep the rest of the approved profile when its skills change", async () => {
    const u = await withProfile();
    const before = (await getProfileState(u)).approved!;
    expect(await updateSkills(u, ["sql", "Budgeting", "SQL", "Contract farming"])).toEqual({ changed: true });
    const after = (await getProfileState(u)).approved!;
    expect(after).toMatchObject({ version: before.version + 1, preferences: before.preferences, data: { ...before.data, skills: ["SQL", "Budgeting", "Contract farming"] } });
    expect(await updateSkills(u, after.data.skills)).toEqual({ changed: false });
    await expect(updateSkills(u, ["x".repeat(81)])).rejects.toThrow(/80 characters/);
    await expect(updateSkills(u, Array.from({ length: 101 }, (_, i) => `Skill ${i}`))).rejects.toThrow(/100 skills/);
    await startManualDraft(u);
    await expect(updateSkills(u, ["Sales"])).rejects.toThrow(/draft profile open/);
  });

  it("find a company's board from its name alone", async () => {
    expect(boardNames("Example Labs Pvt. Ltd.")).toEqual(["examplelabs", "example-labs"]);
    const u = await makeUser();
    const name = `Radar ${randomUUID().slice(0, 8).replace(/-/g, "")}`;
    const slug = name.toLowerCase().replace(" ", "");
    const fetcher: Fetcher = async (url) => (url.startsWith(`https://api.lever.co/v0/postings/${slug}?`)
      ? Response.json(["Product Manager", "Designer"].map((t, i) => ({ id: `${i}`, text: t, hostedUrl: `https://jobs.lever.co/${slug}/${i}`, categories: {} })))
      : new Response("{}", { status: 404 }));
    const [hit, miss] = await watchCompanies(u, { companies: `${name}, No Such Firm ${slug}`, roles: "Product Manager" }, fetcher);
    expect(hit).toMatchObject({ found: "board", jobs: 2, forRoles: 1, name });
    expect(miss).toMatchObject({ found: "none" });
    expect((await listFound(u, { source: (hit as { sourceId: string }).sourceId })).rows).toHaveLength(2);
    await expect(watchCompanies(u, { companies: " , ", roles: "" }, fetcher)).rejects.toThrow(/at least one/);
    await expect(watchCompanies(u, { companies: "a1,b1,c1,d1,e1,f1", roles: "" }, fetcher)).rejects.toThrow(/at most 5/);
  });
});
