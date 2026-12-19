import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
const calls: unknown[][] = [];
let idTokenError: unknown = null;
const supabase = {
  auth: {
    signInWithIdToken: async (o: unknown) => { calls.push(["idToken", o]); return { data: {}, error: idTokenError }; },
    getUser: async () => ({ data: { user: { id: "u1", created_at: "2020-01-01T00:00:00Z" } } }),
  },
  rpc: async (fn: string, args: unknown) => { calls.push([fn, args]); return { data: null, error: null }; },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (jar.has(n) ? { value: jar.get(n) } : undefined), delete: (n: string) => jar.delete(n) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));

const { signInWithGoogleToken } = await import("@/app/login/google");
const NONCE = "a".repeat(43);

beforeEach(() => { jar.clear(); calls.length = 0; idTokenError = null; });

describe("signInWithGoogleToken", () => {
  it("refuses a missing token or a malformed nonce without asking Supabase", async () => {
    expect(await signInWithGoogleToken(undefined, NONCE, null)).toEqual({ err: expect.stringContaining("did not finish") });
    expect(await signInWithGoogleToken("tok", "short", null)).toEqual({ err: expect.stringContaining("did not finish") });
    expect(calls).toEqual([]);
  });

  it("says so when Supabase rejects the token", async () => {
    idTokenError = { message: "bad nonce" };
    expect(await signInWithGoogleToken("tok", NONCE, null)).toEqual({ err: expect.stringContaining("did not finish") });
  });

  it("signs in with the nonce, uses the invite and join cookies, and goes to the profile or the shared job", async () => {
    jar.set("jh_invite", "ABCD2345").set("jh_join", "pm-jobs");
    await expect(signInWithGoogleToken("tok", NONCE, "https://evil.test")).rejects.toThrow("redirect:/profile");
    expect(calls[0]).toEqual(["idToken", { provider: "google", token: "tok", nonce: NONCE }]);
    expect(calls.map((c) => c[0])).toEqual(expect.arrayContaining(["claim_join_source", "redeem_invite"]));
    expect(jar.size).toBe(0);
    await expect(signInWithGoogleToken("tok", NONCE, "/share?url=x")).rejects.toThrow("redirect:/share?url=x");
  });
});
