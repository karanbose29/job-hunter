/**
 * Runs against LOCAL Supabase only. Checks the Hunt Agent groundwork: forwarding aliases,
 * the candidate's own AI keys in Vault (owner-only, server-only decryption, removed with the
 * row and with the account), and the new source labels.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";

function env() {
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
const E = env();
const URL_ = E.NEXT_PUBLIC_SUPABASE_URL;
if (!URL_?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");

const admin = createClient(URL_, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(URL_, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

async function makeUser(): Promise<{ client: SupabaseClient; userId: string }> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = createClient(URL_, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  return { client, userId: data.user.id };
}

// The server reads keys with the public key and the cron secret, as the scheduled jobs do.
const SECRET = randomBytes(32).toString("hex");
const serverKey = (userId: string, provider: string, secret = SECRET, client: SupabaseClient = anon) =>
  client.rpc("get_user_ai_secret", { p_secret: secret, p_user_id: userId, p_provider: provider });

const fakeKey = () => `test-key-${randomUUID()}`;
// Vault is not reachable through the API at all, so these checks read it with psql.
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const sql = (q: string) => execFileSync("psql", [DB, "-Atc", q]).toString().trim();
const vaultHas = (secretId: string) =>
  sql(`select count(*) from vault.secrets where id = '${secretId.replace(/[^0-9a-f-]/g, "")}'`) === "1";
const vaultHoldsPlain = (text: string) =>
  sql(`select count(*) from vault.secrets where secret like '%${text.replace(/[^A-Za-z0-9-]/g, "")}%'`) !== "0";

let A: { client: SupabaseClient; userId: string };
let B: { client: SupabaseClient; userId: string };

beforeAll(async () => {
  const hash = "\\x" + createHash("sha256").update(SECRET).digest("hex");
  const { error } = await admin.from("alert_cron_keys").insert({ key_hash: hash });
  if (error) throw error;
  A = await makeUser();
  B = await makeUser();
});

describe("forwarding alias and quota", () => {
  it("every new account gets its own alias, readable but not writable by the candidate", async () => {
    const a = (await A.client.from("accounts").select("inbound_alias, monthly_agent_runs, quota_period_start").single()).data!;
    const b = (await B.client.from("accounts").select("inbound_alias").single()).data!;
    expect(a.inbound_alias).toMatch(/^jh_[0-9a-f]{10}$/);
    expect(b.inbound_alias).toMatch(/^jh_[0-9a-f]{10}$/);
    expect(a.inbound_alias).not.toBe(b.inbound_alias);
    expect(a.monthly_agent_runs).toBe(0);
    expect(new Date(a.quota_period_start).getUTCDate()).toBe(1);

    const upd = await A.client.from("accounts").update({ inbound_alias: "jh_mine", monthly_agent_runs: 0 }).eq("user_id", A.userId).select();
    expect(upd.data ?? []).toEqual([]);
    const still = (await A.client.from("accounts").select("inbound_alias").single()).data!;
    expect(still.inbound_alias).toBe(a.inbound_alias);
  });
});

describe("candidate's own AI keys", () => {
  it("stores the key in Vault and returns only metadata", async () => {
    const key = fakeKey();
    const { data, error } = await A.client.rpc("upsert_user_ai_connection", {
      p_provider: "gemini", p_api_key: key, p_key_hint: "..." + key.slice(-4), p_default_model: "gemini-flash",
    });
    expect(error).toBeNull();
    expect(JSON.stringify(data)).not.toContain(key);
    expect(data).toMatchObject({ provider: "gemini", key_hint: "..." + key.slice(-4), is_valid: true, verified_at: null });

    const rows = (await A.client.from("user_ai_connections").select("*")).data!;
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(key);
    // Stored encrypted: the secret column never holds the key as typed.
    expect(vaultHas(rows[0].vault_secret_id)).toBe(true);
    expect(vaultHoldsPlain(key)).toBe(false);
  });

  it("replacing a key keeps one row and one secret, and resets verification", async () => {
    await A.client.rpc("upsert_user_ai_connection", { p_provider: "openai", p_api_key: fakeKey(), p_key_hint: "...1111", p_default_model: "m1" });
    const first = (await A.client.from("user_ai_connections").select("id, vault_secret_id").eq("provider", "openai").single()).data!;
    await admin.from("user_ai_connections").update({ verified_at: new Date().toISOString() }).eq("id", first.id);

    const second = fakeKey();
    await A.client.rpc("upsert_user_ai_connection", { p_provider: "openai", p_api_key: second, p_key_hint: "...2222", p_default_model: "m2" });
    const row = (await A.client.from("user_ai_connections").select("*").eq("provider", "openai").single()).data!;
    expect(row.id).toBe(first.id);
    expect(row.vault_secret_id).toBe(first.vault_secret_id);
    expect(row).toMatchObject({ key_hint: "...2222", default_model: "m2", verified_at: null });
    expect((await serverKey(A.userId, "openai")).data).toBe(second);
  });

  it("user B cannot read, change or delete user A's connections", async () => {
    const read = await B.client.from("user_ai_connections").select("*").eq("user_id", A.userId);
    expect(read.data).toEqual([]);
    const del = await B.client.from("user_ai_connections").delete().eq("user_id", A.userId).select();
    expect(del.data ?? []).toEqual([]);
    expect((await B.client.rpc("upsert_user_ai_connection", { p_provider: "zzz", p_api_key: fakeKey(), p_key_hint: "...x", p_default_model: "m" })).error).toBeTruthy();
    // B's delete function only ever touches B's own rows.
    expect((await B.client.rpc("delete_user_ai_connection", { p_provider: "gemini" })).data).toBe(false);
    expect((await A.client.from("user_ai_connections").select("id")).data).toHaveLength(2);
  });

  it("candidates cannot write rows directly, so a row cannot point at someone else's secret", async () => {
    const a = (await A.client.from("user_ai_connections").select("vault_secret_id").eq("provider", "gemini").single()).data!;
    const ins = await B.client.from("user_ai_connections").insert({
      user_id: B.userId, provider: "gemini", vault_secret_id: a.vault_secret_id, key_hint: "...x", default_model: "m",
    });
    expect(ins.error).toBeTruthy();
    const upd = await A.client.from("user_ai_connections").update({ is_valid: false }).eq("provider", "gemini").select();
    expect(upd.error ?? (upd.data?.length === 0)).toBeTruthy();
  });

  it("only a caller with the server secret can decrypt a key", async () => {
    // Signed-in sessions cannot call it at all, even with the right secret.
    for (const secret of ["", "wrong-" + SECRET.slice(6), SECRET]) {
      const asUser = await serverKey(A.userId, "openai", secret, A.client);
      expect(asUser.error?.message).toMatch(/permission denied/i);
      expect(asUser.data).toBeNull();
    }
    // The public key alone, with no secret or a wrong one, is refused before Vault is read.
    for (const secret of ["", "x".repeat(64), randomBytes(32).toString("hex")]) {
      const asAnon = await serverKey(A.userId, "openai", secret);
      expect(asAnon.error?.code).toBe("42501");
      expect(asAnon.error?.message).toBe("not allowed");
      expect(asAnon.data).toBeNull();
    }
    const missing = await anon.rpc("get_user_ai_secret", { p_user_id: A.userId, p_provider: "openai" });
    expect(missing.error).toBeTruthy();
    // With the server secret it returns the decrypted key.
    const asServer = await serverKey(A.userId, "openai");
    expect(asServer.error).toBeNull();
    expect(asServer.data).toMatch(/^test-key-/);
  });

  it("signed-out visitors cannot store or remove keys", async () => {
    const up = await anon.rpc("upsert_user_ai_connection", { p_provider: "gemini", p_api_key: fakeKey(), p_key_hint: "...x", p_default_model: "m" });
    expect(up.error).toBeTruthy();
    const del = await anon.rpc("delete_user_ai_connection", { p_provider: "gemini" });
    expect(del.error).toBeTruthy();
  });

  it("removing a connection removes its Vault secret", async () => {
    const secretId = (await A.client.from("user_ai_connections").select("vault_secret_id").eq("provider", "gemini").single()).data!.vault_secret_id as string;
    expect(vaultHas(secretId)).toBe(true);
    expect((await A.client.rpc("delete_user_ai_connection", { p_provider: "gemini" })).data).toBe(true);
    expect((await serverKey(A.userId, "gemini")).data).toBeNull();
    expect(vaultHas(secretId)).toBe(false);

    // A direct delete of the row (allowed for the owner) removes the secret too.
    const openai = (await A.client.from("user_ai_connections").select("vault_secret_id").eq("provider", "openai").single()).data!.vault_secret_id as string;
    await A.client.from("user_ai_connections").delete().eq("provider", "openai");
    expect(vaultHas(openai)).toBe(false);
  });

  it("deleting the account removes the candidate's Vault secrets", async () => {
    const C = await makeUser();
    await C.client.rpc("upsert_user_ai_connection", { p_provider: "anthropic", p_api_key: fakeKey(), p_key_hint: "...c", p_default_model: "m" });
    const secretId = (await C.client.from("user_ai_connections").select("vault_secret_id").single()).data!.vault_secret_id as string;
    await C.client.rpc("begin_account_deletion");
    const del = await C.client.rpc("delete_my_account");
    expect(del.error).toBeNull();
    expect((await admin.from("user_ai_connections").select("id").eq("user_id", C.userId)).data).toEqual([]);
    expect(vaultHas(secretId)).toBe(false);
  });
});

describe("source and confidence labels", () => {
  it("answers default to verified, accept inferred, refuse anything else", async () => {
    const q = `Why us ${randomUUID()}?`;
    const mine = await A.client.from("saved_answers").insert({ user_id: A.userId, question: q, answer: "x" }).select("confidence").single();
    expect(mine.data?.confidence).toBe("verified");
    const agent = await A.client.from("saved_answers").insert({ user_id: A.userId, question: q + "2", answer: "y", confidence: "inferred" }).select("confidence").single();
    expect(agent.data?.confidence).toBe("inferred");
    const bad = await A.client.from("saved_answers").insert({ user_id: A.userId, question: q + "3", answer: "z", confidence: "guessed" });
    expect(bad.error).toBeTruthy();
  });

  it("existing rows are labelled and one forwarded email cannot add the same posting twice", () => {
    expect(sql("select count(*) from public.found_jobs where from_catalog <> (source_type = 'catalog')")).toBe("0");
    expect(sql("select count(*) from public.accounts where inbound_alias is null")).toBe("0");
    expect(sql("select indexdef from pg_indexes where indexname = 'found_jobs_one_per_inbound_message'"))
      .toContain("(user_id, inbound_message_id, external_id) WHERE (inbound_message_id IS NOT NULL)");
    expect(sql("select indexdef from pg_indexes where indexname = 'applications_one_per_inbound_message'"))
      .toContain("(user_id, inbound_message_id) WHERE (inbound_message_id IS NOT NULL)");
  });
});
