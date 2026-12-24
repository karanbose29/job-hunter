/**
 * Runs against LOCAL Supabase only. Reading a CV again with the real database: the agreement, pause and
 * limits, the run handed back, the call recorded, and the draft that replaces the rules' one. The AI
 * is stood in for, and the CV is invented.
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HARD } from "../../evals/cv-replay/hard-fixtures";
import { recordHostedCall } from "@/lib/ai/hosted-usage";
import { jobsIn } from "@/lib/cv/confidence";
import { readAgainOffer, readCvAgain, type ReadDeps } from "@/lib/services/cv-read-again";
import { ConsentNeededError, setHostedAgreed } from "@/lib/services/hunt";
import { getProfileState, saveDraft, uploadCv } from "@/lib/services/profile";
import type { Ctx } from "@/lib/services/types";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const auth = { auth: { persistSession: false } };
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, auth);
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, auth);
const CRON = randomBytes(32).toString("hex");
const hash = "\\x" + createHash("sha256").update(CRON).digest("hex");

const TEXT = HARD.find((c) => c.id === "dates with dots")!.text;
const REPLY = JSON.stringify({ skills: ["SQL", "Excel"], jobs: [
  { head: [2, 3], title: "Program Manager", employer: "Lotus Pay", from: "04.2020", to: "Present", lines: [4] },
  { head: [5, 6], title: "Analyst", employer: "Kestrel Lending", from: "07.2016", to: "03.2020", lines: [] },
] });

let ctx: Ctx;
const ask = vi.fn();
const deps = (): ReadDeps => ({
  anon, cronSecret: CRON, on: async () => true, hostedEngine: async () => ({ provider: "gemini", model: "gemini-3.5-flash-lite" }),
  completeHosted: (async (input: unknown) => { ask(input); return { raw: REPLY, model: "m", provider: "gemini", parsed: { ok: false, error: "" } }; }) as never,
});
const account = async () => (await ctx.supabase.from("accounts").select("hosted_ai_used, hosted_ai_calls").single()).data!;

beforeAll(async () => {
  expect((await admin.from("alert_cron_keys").insert({ key_hash: hash })).error).toBeNull();
  const email = `test-${randomUUID()}@example.test`, password = randomUUID();
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (made.error) throw made.error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, auth);
  if ((await supabase.auth.signInWithPassword({ email, password })).error) throw new Error("sign in");
  ctx = { supabase, userId: made.data.user.id };
  await uploadCv(ctx, new File([TEXT], "cv.txt"));
});
afterAll(async () => {
  await admin.auth.admin.deleteUser(ctx.userId);
  await admin.from("alert_cron_keys").delete().eq("key_hash", hash);
});

describe("reading an uploaded CV again", () => {
  it("is offered on the rules' draft, and sends nothing before the candidate agrees", async () => {
    const { draft } = await getProfileState(ctx);
    expect(jobsIn(draft!.data)).toHaveLength(0);
    expect(await readAgainOffer(ctx, draft!, deps())).toEqual({ edited: false });
    await expect(readCvAgain(ctx, {}, deps())).rejects.toBeInstanceOf(ConsentNeededError);
    expect(ask).not.toHaveBeenCalled();
    expect(await account()).toMatchObject({ hosted_ai_calls: 0 });
    expect((await getProfileState(ctx)).draft!.id).toBe(draft!.id);
  });

  it("then replaces the draft, hands the run back and counts the call", async () => {
    await setHostedAgreed(ctx, true);
    const before = (await getProfileState(ctx)).draft!;
    await saveDraft(ctx, before.data, { ...before.preferences, locations: "Pune" });
    expect(await readCvAgain(ctx, {}, deps())).toBe("read");
    const { draft } = await getProfileState(ctx);
    expect(jobsIn(draft!.data).map((j) => j.where)).toEqual(["Lotus Pay", "Kestrel Lending"]);
    expect(draft).toMatchObject({ source_cv_id: before.source_cv_id, preferences: { locations: "Pune" } });
    expect(await account()).toEqual({ hosted_ai_used: 0, hosted_ai_calls: 1 });
    expect(JSON.stringify(ask.mock.calls)).not.toMatch(/asha|example\.test/i);
    // Read once: it is not offered on its own result.
    expect(await readAgainOffer(ctx, draft!, deps())).toBeNull();
  });

  it("stops at the month's calls", async () => {
    await uploadCv(ctx, new File([TEXT], "cv.txt"));
    expect((await admin.from("accounts").update({ hosted_ai_calls: 20 }).eq("user_id", ctx.userId)).error).toBeNull();
    ask.mockClear();
    await expect(readCvAgain(ctx, {}, deps())).rejects.toThrow(/used your share/);
    expect(ask).not.toHaveBeenCalled();
    expect(jobsIn((await getProfileState(ctx)).draft!.data)).toHaveLength(0);
  });

  it("is recorded for /admin as its own kind of call, with no user id", async () => {
    vi.stubEnv("CRON_SECRET", CRON);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", E.NEXT_PUBLIC_SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", E.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    const model = `test-${randomUUID()}`;
    const failed = vi.spyOn(console, "error");
    await recordHostedCall({ kind: "cv_read", units: 0, provider: "gemini", model, ok: true, input: 3000, output: 900 });
    vi.unstubAllEnvs();
    expect(failed).not.toHaveBeenCalled();
    failed.mockRestore();
  });
});
