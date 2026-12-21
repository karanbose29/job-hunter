import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: { event: string; distinct_id: string; properties: Record<string, unknown> }[] = [];
let headerValues: Record<string, string> = {};
let insideRequest = true;
vi.mock("next/headers", () => ({
  headers: async () => {
    if (!insideRequest) throw new Error("headers() outside a request");
    return { get: (k: string) => headerValues[k] ?? null };
  },
}));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => fn() }));

const { EVENTS, optedOut, posthogAppUrl, recordingAllowed } = await import("@/lib/analytics");
const { trackEvent } = await import("@/lib/analytics-server");
/** A signed-in account; `admin` makes is_admin() say yes. */
const ctx = (admin = false) => ({ userId: "u1", supabase: { rpc: async (fn: string) => ({ data: fn === "is_admin" ? admin : null, error: null }) } } as unknown as Parameters<typeof trackEvent>[0]);

beforeEach(() => {
  sent.length = 0;
  headerValues = {};
  insideRequest = true;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response("{}");
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("which pages are recorded", () => {
  it("never records sign-in, password, join, account, admin or extension pages", () => {
    for (const p of ["/login", "/login?err=x", "/forgot-password", "/reset-password", "/auth/confirm", "/join/naukri", "/account", "/account/export", "/admin", "/extension"]) {
      expect(recordingAllowed(p), p).toBe(false);
    }
  });
  it("records the rest, without mistaking similar names", () => {
    for (const p of ["/", "/profile", "/hunt", "/track", "/jobs/123", "/accounts-help", "/administer"]) expect(recordingAllowed(p), p).toBe(true);
  });
});

describe("Global Privacy Control and Do Not Track", () => {
  it("opt out from the browser's flags and the request headers", () => {
    expect(optedOut({ gpc: true })).toBe(true);
    expect(optedOut({ gpc: "1" })).toBe(true);
    expect(optedOut({ dnt: "1" })).toBe(true);
    expect(optedOut({ dnt: "yes" })).toBe(true);
    expect(optedOut({ gpc: false, dnt: "0" })).toBe(false);
    expect(optedOut({})).toBe(false);
  });
});

describe("the Open PostHog link on /admin", () => {
  it("needs both the key and a numeric project id, and points at PostHog's app, not its ingest host", () => {
    expect(posthogAppUrl()).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    expect(posthogAppUrl()).toBeNull();
    vi.stubEnv("POSTHOG_PROJECT_ID", "824307");
    expect(posthogAppUrl()).toBe("https://us.posthog.com/project/824307");
    vi.stubEnv("POSTHOG_PROJECT_ID", "824307/../evil");
    expect(posthogAppUrl()).toBeNull();
  });
});

describe("server events", () => {
  it("lists the eight milestones from the brief", () => {
    expect([...EVENTS].sort()).toEqual(["answer_verified", "application_marked_applied", "cv_saved", "hunt_adapt_completed", "hunt_prepare_completed", "landing_preview_completed", "match_score_drift", "referral_imported", "share_opened", "share_saved", "signup_completed", "tutorial_opened"]);
  });

  it("send nothing without a key", async () => {
    await trackEvent(ctx(), "cv_saved");
    expect(sent).toEqual([]);
  });

  it("send the event by account id only, to the US host", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    await trackEvent(ctx(), "hunt_prepare_completed", { ai: "job_hunter" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: "hunt_prepare_completed", distinct_id: "u1", properties: { ai: "job_hunter" } });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://us.i.posthog.com/i/v0/e/");
  });

  it("send nothing when the request carried Global Privacy Control or Do Not Track", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    headerValues = { "sec-gpc": "1" };
    await trackEvent(ctx(), "cv_saved");
    headerValues = { dnt: "1" };
    await trackEvent(ctx(), "cv_saved");
    expect(sent).toEqual([]);
  });

  it("tag accounts an admin marked as test accounts, and say false for the rest", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    const row = (is_test: boolean) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_test }, error: null }) }) }) });
    const withRow = (is_test: boolean) => ({ ...ctx(), supabase: { ...ctx().supabase, from: () => row(is_test) } } as unknown as Parameters<typeof trackEvent>[0]);
    await trackEvent(withRow(true), "cv_saved");
    await trackEvent(withRow(false), "cv_saved");
    await trackEvent(ctx(), "cv_saved"); // the flag cannot be read: not a test account
    expect(sent.map((e) => (e.properties.$set as { test_account: boolean }).test_account)).toEqual([true, false, false]);
  });

  it("send nothing for admin accounts, so testing never counts", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    await trackEvent(ctx(true), "application_marked_applied", { how: "moved" });
    expect(sent).toEqual([]);
  });

  it("never throw: outside a request, or when PostHog is down", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    insideRequest = false;
    await expect(trackEvent(ctx(), "cv_saved")).resolves.toBeUndefined();
    insideRequest = true;
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    await expect(trackEvent(ctx(), "cv_saved")).resolves.toBeUndefined();
  });
});

describe("isNewSignUp", async () => {
  const { isNewSignUp } = await import("@/lib/analytics");
  const now = Date.parse("2026-12-21T10:00:00Z");
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
  it("counts an email sign-up confirmed days after the account was made", () => {
    expect(isNewSignUp({ created_at: hoursAgo(72), email_confirmed_at: hoursAgo(0.01) }, "email", now)).toBe(true);
  });
  it("does not count a confirmation from long ago", () => {
    expect(isNewSignUp({ created_at: hoursAgo(72), email_confirmed_at: hoursAgo(48) }, "email", now)).toBe(false);
    expect(isNewSignUp({ created_at: hoursAgo(72), email_confirmed_at: null }, "email", now)).toBe(false);
  });
  it("counts a Google or LinkedIn account made in the last hour, not an older one", () => {
    expect(isNewSignUp({ created_at: hoursAgo(0.1) }, "google", now)).toBe(true);
    expect(isNewSignUp({ created_at: hoursAgo(5), email_confirmed_at: hoursAgo(0.01) }, "linkedin_oidc", now)).toBe(false);
  });
});
