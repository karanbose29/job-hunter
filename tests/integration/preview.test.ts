/** The landing preview's one database function, against LOCAL Supabase only, with synthetic jobs. */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const SECRET = randomBytes(32).toString("hex");
// A made-up role word keeps other local jobs out of the answer.
const word = `zq${randomBytes(4).toString("hex")}`;

type Posting = { title: string; skills: string[] };
const ask = (args: Record<string, unknown> = {}, secret = SECRET) =>
  anon.rpc("preview_candidates", { p_secret: secret, p_roles: [`${word} manager`], p_cities: ["bengaluru", "bangalore"], p_skills: ["SQL", "A/B testing", "R", "C++"], ...args });

let companyId = "";
afterAll(async () => void (await admin.from("catalog_companies").delete().eq("id", companyId)));

beforeAll(async () => {
  const key = await admin.from("alert_cron_keys").insert({ key_hash: `\\x${createHash("sha256").update(SECRET).digest("hex")}` });
  if (key.error) throw key.error;
  const board = `preview-${randomUUID()}`;
  const c = await admin.from("catalog_companies").insert({ company: "Synthetic preview", active: false, provider: "lever", board }).select("id").single();
  if (c.error) throw c.error;
  companyId = c.data.id;
  const row = (n: number, title: string, location: string, extra: object = {}) => ({
    company_id: c.data.id, external_id: `${n}`, title, company: "Synthetic preview", location, url: `https://jobs.lever.co/${board}/${n}`, details: "Use SQL and A/B  tests. Report to our director.", ...extra,
  });
  const { error } = await admin.from("catalog_jobs").insert([
    row(1, `${word} Manager`, "Mumbai"),
    row(2, `Senior ${word} Manager`, "Bangalore, India", { details: "You will run A/B testing in C++ and R." }),
    row(3, `${word} Manager`, "Berlin"),
    row(4, `${word} Manager`, "Remote - Germany"),
    row(5, `${word} Manager`, "Bengaluru", { gone_at: new Date().toISOString() }),
  ].map((r) => ({ ...r, gone_at: (r as { gone_at?: string }).gone_at ?? null })));
  if (error) throw error;
});

it("returns open jobs in India or remote, own city first, with the skills each ad mentions", async () => {
  const { data, error } = await ask();
  expect(error).toBeNull();
  const mine = (data.postings as Posting[]).filter((p) => p.title.includes(word));
  expect(mine.map((p) => p.title)).toEqual([`Senior ${word} Manager`, `${word} Manager`, `${word} Manager`]);
  expect(mine[0].skills).toEqual(["A/B testing", "R", "C++"]); // "R" only as a word of its own
  expect(mine[1].skills).toEqual(["SQL"]);
  expect(data.total).toBeGreaterThanOrEqual(4);
  expect(JSON.stringify(data)).not.toContain("Report to our director"); // never the ad's text
  expect((data.postings as Posting[]).length).toBeLessThanOrEqual(200);
});

it("needs the server's secret and refuses oversized questions", async () => {
  expect((await ask({}, "x".repeat(40))).error?.message).toBe("not allowed");
  expect((await ask({ p_roles: Array(6).fill("a") })).error?.message).toBe("too many inputs");
});

it("still gives visitors no way to read the job list themselves", async () => {
  expect((await anon.from("catalog_jobs").select("id").limit(1)).error?.code).toBe("42501");
});
