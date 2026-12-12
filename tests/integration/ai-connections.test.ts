/**
 * Runs against LOCAL Supabase only. Saving and removing a candidate's own AI key through the
 * app's service, with the provider check stubbed (no provider is ever called here), and the
 * server-side check record that needs the cron secret.
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { runByokCompletion } from "@/lib/ai/byok-router";
import { deleteAiConnection, listAiConnections, saveAiConnection } from "@/lib/services/ai-connections";
import { UserError } from "@/lib/services/types";

function env() {
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
const E = env();
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const SECRET = randomBytes(32).toString("hex");

async function makeUser(): Promise<{ supabase: SupabaseClient; userId: string }> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const signIn = await supabase.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  return { supabase, userId: data.user.id };
}

const KEY = `AIzaTest${randomBytes(12).toString("hex")}`;
let U: { supabase: SupabaseClient; userId: string };

beforeAll(async () => {
  const { error } = await admin.from("alert_cron_keys").insert({ key_hash: "\\x" + createHash("sha256").update(SECRET).digest("hex") });
  if (error) throw error;
  U = await makeUser();
});

describe("connecting a candidate's own AI key", () => {
  it("a key the provider rejects is not saved", async () => {
    const verify = vi.fn(async () => ({ ok: false as const, error: "The provider rejected this key." }));
    await expect(saveAiConnection(U, { provider: "gemini", apiKey: KEY }, { verify, anon, cronSecret: SECRET })).rejects.toBeInstanceOf(UserError);
    expect(await listAiConnections(U)).toEqual([]);
  });

  it("a working key is saved encrypted, marked checked, and only its last four characters are shown", async () => {
    const verify = vi.fn(async () => ({ ok: true as const, resolvedModel: "gemini-3.6-flash" }));
    const row = await saveAiConnection(U, { provider: "gemini", apiKey: ` ${KEY} `, model: "gemini-3.6-flash" }, { verify, anon, cronSecret: SECRET });
    expect(verify).toHaveBeenCalledWith({ provider: "gemini", apiKey: KEY, model: "gemini-3.6-flash" });
    expect(row).toMatchObject({ provider: "gemini", key_hint: "..." + KEY.slice(-4), default_model: "gemini-3.6-flash", is_valid: true });
    expect(row.verified_at).not.toBeNull();
    expect(JSON.stringify(await listAiConnections(U))).not.toContain(KEY);
  });

  it("the server reads that key back with the cron secret and sends it only in a header", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: readFileSync("fixtures/sample-ai-reply.json", "utf8") }] } }],
    }), { status: 200 }));
    const out = await runByokCompletion({ userId: U.userId, provider: "gemini", systemPrompt: "S", userPrompt: "U" }, { anon, cronSecret: SECRET, fetcher });
    expect(out.parsed.ok).toBe(true);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).not.toContain(KEY);
    expect((init!.headers as Record<string, string>)["x-goog-api-key"]).toBe(KEY);
  });

  it("models not offered for a provider and unknown providers are refused before any check", async () => {
    const verify = vi.fn();
    await expect(saveAiConnection(U, { provider: "openai", apiKey: KEY, model: "gpt-4o-mini" }, { verify, anon, cronSecret: SECRET })).rejects.toBeInstanceOf(UserError);
    await expect(saveAiConnection(U, { provider: "mistral", apiKey: KEY }, { verify, anon, cronSecret: SECRET })).rejects.toBeInstanceOf(UserError);
    expect(verify).not.toHaveBeenCalled();
  });

  it("recording a check needs the server secret and cannot be done from a signed-in session", async () => {
    const asUser = await U.supabase.rpc("cron_record_ai_connection_check", { p_secret: SECRET, p_user_id: U.userId, p_provider: "gemini", p_valid: false });
    expect(asUser.error?.message).toMatch(/permission denied/i);
    const wrong = await anon.rpc("cron_record_ai_connection_check", { p_secret: "x".repeat(64), p_user_id: U.userId, p_provider: "gemini", p_valid: false });
    expect(wrong.error?.code).toBe("42501");
    const ok = await anon.rpc("cron_record_ai_connection_check", { p_secret: SECRET, p_user_id: U.userId, p_provider: "gemini", p_valid: false });
    expect(ok.data).toBe(true);
    expect((await listAiConnections(U))[0]).toMatchObject({ is_valid: false });
  });

  it("disconnecting deletes the key", async () => {
    expect(await deleteAiConnection(U, "gemini")).toBe(true);
    expect(await listAiConnections(U)).toEqual([]);
    expect(await deleteAiConnection(U, "gemini")).toBe(false);
    await expect(runByokCompletion({ userId: U.userId, provider: "gemini", systemPrompt: "S", userPrompt: "U" }, { anon, cronSecret: SECRET, fetcher: vi.fn() }))
      .rejects.toThrow(/No Gemini key is connected/);
  });
});
