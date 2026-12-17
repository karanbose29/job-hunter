/** Runs against LOCAL Supabase only: "sort lower" rules from skip reasons on Hunt. Synthetic data only. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportAll } from "@/lib/services/account";
import { listQueue } from "@/lib/services/hunt-page";
import { addSortRule, listSortRules, removeSortRule } from "@/lib/services/sort-rules";
import { UserError, type Ctx } from "@/lib/services/types";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter((m) => m !== null).map((m) => [m[1], m[2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const opts = { auth: { persistSession: false } };
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, opts);

async function makeUser(): Promise<Ctx> {
  const creds = { email: `test-${randomUUID()}@example.test`, password: randomUUID() };
  const { data, error } = await admin.auth.admin.createUser({ ...creds, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  expect((await supabase.auth.signInWithPassword(creds)).error).toBeNull();
  return { supabase, userId: data.user.id };
}

let A: Ctx;
let B: Ctx;
let pv: string;
const found: Record<string, string> = {};
beforeAll(async () => {
  [A, B] = await Promise.all([makeUser(), makeUser()]);
  const p = await admin.from("profile_versions").insert({
    user_id: A.userId, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {},
    data: { full_name: "Asha Example", headline: "Product manager", location: "Pune", skills: ["SQL"], facts: [{ id: "F1", kind: "summary", text: "Six years in payments products" }] },
  }).select("id").single();
  if (p.error) throw p.error;
  pv = p.data.id;
  const src = await admin.from("job_sources").insert({ user_id: A.userId, provider: "lever", board: "sort-rules", company: "Many" }).select("id").single();
  if (src.error) throw src.error;
  const row = (key: string, company: string, location: string | null, seen: string) => ({
    user_id: A.userId, source_id: src.data.id, external_id: key, title: "Senior Product Manager", company, location, url: `https://jobs.lever.co/sort-rules/${key}`, summary: "",
    first_seen_at: seen, match_level: "meets", match_profile_version: pv, match: { method: "preferences_v3", level: "meets", criteria: [], to_check: 0, skills: [] },
  });
  const rows = await admin.from("found_jobs").insert([
    row("sw1", "Swiggy", "Bengaluru, Karnataka", "2026-12-15T00:00:00Z"),
    row("sw2", "Swiggy Pvt. Ltd.", "Bengaluru", "2026-12-14T00:00:00Z"),
    row("cred", "CRED", "Bengaluru", "2026-12-13T00:00:00Z"),
    row("nowhere", "Zepto", null, "2026-12-12T00:00:00Z"),
  ]).select("id, external_id");
  if (rows.error) throw rows.error;
  for (const r of rows.data) found[r.external_id] = r.id;
});
afterAll(async () => { await Promise.all([A, B].map((u) => admin.auth.admin.deleteUser(u.userId))); });

const order = async () => (await listQueue(A, pv)).items.map((i) => [i.company, i.lowered]);

describe("sort-lower rules", () => {
  it("moves a skipped company's other jobs below equal fits, names why, and Remove puts them back", async () => {
    expect((await order()).map(([c]) => c)).toEqual(["Swiggy", "Swiggy Pvt. Ltd.", "CRED", "Zepto"]);
    const r = await addSortRule(A, found.sw1, "company");
    expect(r).toMatchObject({ kind: "company", value: "Swiggy", match_key: "swiggy" });
    expect(await order()).toEqual([["CRED", null], ["Zepto", null], ["Swiggy", "Sorted lower: Swiggy"], ["Swiggy Pvt. Ltd.", "Sorted lower: Swiggy"]]);
    // The same reason again keeps the one rule.
    expect((await addSortRule(A, found.sw2, "company")).id).toBe(r.id);
    await removeSortRule(A, r.id);
    expect((await order()).map(([c]) => c)).toEqual(["Swiggy", "Swiggy Pvt. Ltd.", "CRED", "Zepto"]);
  });

  it("names a place from the location, and refuses one for a job with none", async () => {
    expect(await addSortRule(A, found.sw1, "place")).toMatchObject({ kind: "place", value: "Bengaluru", match_key: "bengaluru" });
    await expect(addSortRule(A, found.nowhere, "place")).rejects.toBeInstanceOf(UserError);
    await expect(addSortRule(A, found.sw1, "salary")).rejects.toBeInstanceOf(UserError);
    expect((await order())[0][0]).toBe("Zepto");
    for (const x of await listSortRules(A)) await removeSortRule(A, x.id);
  });

  it("keeps each candidate's rules and postings to themselves", async () => {
    await expect(addSortRule(B, found.sw1, "company")).rejects.toBeInstanceOf(UserError);
    const mine = await addSortRule(A, found.cred, "title");
    expect(await listSortRules(B)).toEqual([]);
    await removeSortRule(B, mine.id);
    expect((await listSortRules(A)).map((x) => x.id)).toEqual([mine.id]);
    const sneak = await B.supabase.from("hunt_sort_rules").insert({ user_id: A.userId, kind: "company", value: "Sneaky" });
    expect(sneak.error).not.toBeNull();
    expect((await A.supabase.from("hunt_sort_rules").update({ value: "Changed" }).eq("id", mine.id).select()).data ?? []).toEqual([]);
    expect((await exportAll(A)).hunt_sort_rules).toEqual([expect.objectContaining({ id: mine.id, value: "Senior Product Manager" })]);
    await removeSortRule(A, mine.id);
  });

  it("holds at most 100 rules", async () => {
    const C = await makeUser();
    const filler = Array.from({ length: 100 }, (_, n) => ({ user_id: C.userId, kind: "company", value: `Company ${n}` }));
    expect((await admin.from("hunt_sort_rules").insert(filler)).error).toBeNull();
    const over = await C.supabase.from("hunt_sort_rules").insert({ user_id: C.userId, kind: "company", value: "One more" });
    expect(over.error?.message).toMatch(/limit reached/);
    await admin.auth.admin.deleteUser(C.userId);
  });
});
