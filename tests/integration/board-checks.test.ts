/**
 * Scheduled re-checks of followed job boards, against LOCAL Supabase only. Board responses come
 * from synthetic fixtures through an injected fetcher; nothing touches a real job board.
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Fetcher } from "@/lib/sources/boards";
import { runBoardChecks } from "@/lib/services/board-checks";
import { approveDraft, saveDraft, startManualDraft } from "@/lib/services/profile";
import { addSource, checkSource, listFound } from "@/lib/services/sources";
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
const lever = (ids: string[]) => JSON.stringify(ids.map((id) => ({
  id, text: id.startsWith("pm") ? "Senior Product Manager" : "Data Engineer", hostedUrl: `https://jobs.lever.co/x/${id}`,
  categories: { location: "Bengaluru" }, workplaceType: "hybrid",
})));
/** Serves each board from `boards` by its name in the URL; unknown boards answer 404. */
const serve = (boards: Record<string, string>): Fetcher => async (url) => {
  const name = Object.keys(boards).find((b) => url.includes(`/${b}`));
  return Object.defineProperty(new Response(name ? boards[name] : "{}", { status: name ? 200 : 404 }), "url", { value: url });
};
/** Make a board due for a scheduled check, ahead of any leftovers from other runs. */
const makeDue = (id: string) => admin.from("job_sources").update({ last_checked_at: "2000-01-01T00:00:00Z", created_at: "2000-01-01T00:00:00Z" }).eq("id", id);
const run = (fetcher: Fetcher, secret = SECRET) => runBoardChecks({ anon, secret, fetcher, maxBoards: 100, budgetMs: 20_000 });

beforeAll(async () => {
  const { error } = await admin.from("alert_cron_keys").insert({ key_hash: "\\x" + createHash("sha256").update(SECRET).digest("hex") });
  if (error) throw error;
});

describe("Scheduled board checks", () => {
  it("need the registered secret and are closed to candidates", async () => {
    await expect(run(serve({}), "x".repeat(64))).rejects.toThrow(/not allowed/);
    const u = await makeUser();
    expect((await u.supabase.rpc("cron_claim_board_checks", { p_secret: SECRET })).error).toBeTruthy();
    expect((await anon.rpc("cron_act_as", { p_user: u.userId })).error).toBeTruthy();
  });

  it("re-check due boards, add and retire postings, match them to the owner's profile, and skip boards checked recently", async () => {
    const u = await makeUser();
    await startManualDraft(u);
    await saveDraft(u, profileDataSchema.parse({ full_name: "Synthetic Candidate", location: "Bengaluru", facts: [{ id: "F1", kind: "experience", text: "Product manager for payments, 2018 to 2026" }] }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bangalore", work_arrangement: "hybrid" }));
    await approveDraft(u);
    const board = `sched${randomUUID().slice(0, 8)}`;
    const fresh = `fresh${randomUUID().slice(0, 8)}`;
    const s = await addSource(u, { board: `lever:${board}`, company: "" });
    const f = await addSource(u, { board: `lever:${fresh}`, company: "" });
    await makeDue(s.id);
    const fetched: string[] = [];
    const fetcher: Fetcher = async (url, init) => { fetched.push(url); return serve({ [board]: lever(["pm-1", "de-1"]), [fresh]: lever(["pm-9"]) })(url, init); };
    const first = await run(fetcher);
    expect(first.checked).toBeGreaterThanOrEqual(1);
    expect(fetched.some((x) => x.includes(fresh))).toBe(false); // added just now, not due
    let found = (await listFound(u, { source: s.id })).rows;
    expect(found.map((r) => [r.title, r.match_level]).sort()).toEqual([["Data Engineer", "misses"], ["Senior Product Manager", "meets"]]);
    const src = (await u.supabase.from("job_sources").select("*").eq("id", s.id).single()).data!;
    expect(src).toMatchObject({ last_status: "ok", check_open: false, last_found: 2 });
    // Checked now, so a second run leaves it alone, and the candidate's own check waits 10 minutes as usual.
    fetched.length = 0;
    await run(fetcher);
    expect(fetched.some((x) => x.includes(board))).toBe(false);
    await expect(checkSource(u, s.id, fetcher)).rejects.toThrow(/last 10 minutes/);
    // A day later the board lists a new posting and drops one.
    await makeDue(s.id);
    await run(serve({ [board]: lever(["pm-1", "pm-2"]) }));
    found = (await listFound(u, { source: s.id, show: "open" })).rows;
    expect(found.map((r) => r.external_id).sort()).toEqual(["pm-1", "pm-2"]);
    expect(found.every((r) => r.match_level === "meets")).toBe(true);
    expect((await listFound(u, { source: s.id, show: "gone" })).rows.map((r) => r.external_id)).toEqual(["de-1"]);
    expect(f.id).toBeTruthy();
  });

  it("record a failed board and carry on, and leave matching alone without an approved profile", async () => {
    const u = await makeUser();
    const gone = `gone${randomUUID().slice(0, 8)}`;
    const ok = `ok${randomUUID().slice(0, 8)}`;
    const g = await addSource(u, { board: `lever:${gone}`, company: "" });
    const o = await addSource(u, { board: `lever:${ok}`, company: "" });
    await makeDue(g.id);
    await makeDue(o.id);
    const r = await run(serve({ [ok]: lever(["pm-1"]) }));
    expect(r.failed).toBeGreaterThanOrEqual(1);
    const rows = (await u.supabase.from("job_sources").select("id, last_status, check_open").in("id", [g.id, o.id])).data!;
    expect(rows.find((x) => x.id === g.id)).toMatchObject({ last_status: "not_found", check_open: false });
    expect(rows.find((x) => x.id === o.id)).toMatchObject({ last_status: "ok", check_open: false });
    const found = (await u.supabase.from("found_jobs").select("match_level").eq("source_id", o.id)).data!;
    expect(found).toEqual([{ match_level: null }]);
  });

  it("skip accounts being deleted, and refuse matches for postings from another board", async () => {
    const u = await makeUser();
    const v = await makeUser();
    const b1 = `del${randomUUID().slice(0, 8)}`;
    const s = await addSource(u, { board: `lever:${b1}`, company: "" });
    await makeDue(s.id);
    expect((await u.supabase.rpc("begin_account_deletion")).error).toBeNull();
    const fetched: string[] = [];
    await run(async (url, init) => { fetched.push(url); return serve({})(url, init); });
    expect(fetched.some((x) => x.includes(b1))).toBe(false);
    // A posting of v's cannot be matched through u's board.
    const vb = await addSource(v, { board: `lever:other${randomUUID().slice(0, 8)}`, company: "" });
    const fj = (await admin.from("found_jobs").insert({ user_id: v.userId, source_id: vb.id, external_id: "1", title: "x", company: "x", url: "https://example.com/1" }).select("id").single()).data!;
    const bad = await anon.rpc("cron_record_matches", { p_secret: SECRET, p_source: s.id, p_profile_version: randomUUID(), p_items: [{ id: fj.id, level: "meets", match: {} }] });
    expect(bad.error?.message).toMatch(/not on this board/);
  });
});
