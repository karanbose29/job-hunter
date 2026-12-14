/** Usage measurement: only fixed words can leave, accounts are coded, and it is off without a key. */
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const sent: Promise<unknown>[] = [];
let browser = new Headers();
vi.mock("next/server", async (real) => ({ ...(await real<object>()), after: (fn: () => Promise<unknown>) => void sent.push(fn()) }));
vi.mock("next/headers", () => ({ headers: async () => browser }));
let user: { id: string } | null = null;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }) }));

import { POST } from "@/app/api/seen/route";
import PrivacyPage from "@/app/privacy/page";
import { failedAs, record, usageBody, usageCode } from "@/lib/usage";
import { allowedDetails, EVENTS, pageName } from "@/lib/usage-events";

const ID = "3f0c7c1e-5d52-4b19-9a52-000000000001";
const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response("{}"));
const bodies = () => fetcher.mock.calls.map((c) => JSON.parse(String(c[1].body)));
beforeEach(() => { vi.stubGlobal("fetch", fetcher); vi.stubEnv("POSTHOG_PROJECT_KEY", "phc_made_up"); browser = new Headers(); user = null; });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); fetcher.mockClear(); sent.length = 0; });

describe("what can be sent", () => {
  it("is only a listed word for a listed detail", () => {
    expect(allowedDetails("draft_approved", { kind: "cv", text: "Led a team", email: "a@example.com" })).toEqual({ kind: "cv" });
    expect(allowedDetails("draft_approved", { kind: "Led a team of 12" })).toEqual({});
    expect(allowedDetails("marked_applied", { from: ["hunt", "secret"] })).toEqual({});
    for (const spec of Object.values(EVENTS)) for (const words of Object.values(spec)) for (const w of words as readonly string[]) expect(w).toMatch(/^[a-z_]+$/);
  });
  it("carries a code, never the account id, and makes no person profile", () => {
    const b = usageBody("phc_made_up", ID, "profile_approved", { name: "Asha Rao" });
    expect(JSON.stringify(b)).not.toContain(ID);
    expect(JSON.stringify(b)).not.toContain("Asha");
    expect(b.distinct_id).toBe(usageCode(ID, "phc_made_up"));
    expect(b.properties.$process_person_profile).toBe(false);
    expect(Object.keys(b.properties).sort()).toEqual(["$geoip_disable", "$process_person_profile", "signed_in", "version"]);
  });
  it("gives visitors a new code each time", () => {
    const code = () => usageBody("phc_made_up", null, "page_opened", { page: "home" }).distinct_id;
    expect(code()).not.toBe(code());
  });
  it("names a page without its address", () => {
    expect(pageName("/jobs/3f0c7c1e")).toBe("job");
    expect(pageName("/jobs/new")).toBe("add_job");
    expect(pageName("/contacts/abc")).toBe("contacts");
    for (const p of ["/share", "/unsubscribe", "/auth/confirm", "/reset-password"]) expect(pageName(p)).toBeNull();
  });
});

describe("recording", () => {
  it("goes to PostHog's EU servers after the response", async () => {
    await record(ID, "cv_uploaded", { result: "read" });
    expect(fetcher.mock.calls[0][0]).toBe("https://eu.i.posthog.com/i/v0/e/");
    expect(bodies()[0]).toMatchObject({ event: "cv_uploaded", properties: { result: "read", signed_in: true } });
  });
  it("does nothing without a key, or when the browser asks not to be tracked", async () => {
    vi.stubEnv("POSTHOG_PROJECT_KEY", "");
    await record(ID, "profile_approved", {});
    vi.stubEnv("POSTHOG_PROJECT_KEY", "phc_made_up");
    for (const h of ["sec-gpc", "dnt"]) { browser = new Headers({ [h]: "1" }); await record(ID, "profile_approved", {}); }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("never throws when PostHog is down", async () => {
    fetcher.mockRejectedValueOnce(new Error("down"));
    await record(ID, "profile_approved", {});
    await expect(Promise.all(sent)).resolves.toBeDefined();
  });
  it("puts a failed draft into one word", () => {
    expect([429, 428, 422, 400, 404, 500].map(failedAs)).toEqual(["limit", "needs_agreement", "ai_failed", "refused", "refused", "error"]);
  });
});

describe("/api/seen", () => {
  const call = (body: unknown, headers: Record<string, string> = {}) => POST(new Request("https://job-hunter.tech/api/seen", { method: "POST", headers: { host: "job-hunter.tech", "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
  it("takes a kind of page, and nothing else", async () => {
    expect((await call({ page: "home", path: "/jobs/1", title: "x" })).status).toBe(204);
    expect(bodies()[0].properties).toMatchObject({ page: "home", signed_in: false });
    expect(JSON.stringify(bodies()[0])).not.toContain("/jobs/1");
    expect((await call({ page: "/jobs/1" })).status).toBe(400);
    expect((await call({ page: "home" }, { origin: "https://evil.example" })).status).toBe(403);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("counts inner pages only for someone signed in", async () => {
    await call({ page: "hunt" });
    expect(fetcher).not.toHaveBeenCalled();
    user = { id: ID };
    await call({ page: "hunt" });
    expect(bodies()[0].distinct_id).toBe(usageCode(ID, "phc_made_up"));
  });
});

describe("the privacy notice", () => {
  const page = () => renderToStaticMarkup(<PrivacyPage />);
  it("names PostHog exactly when it is on", () => {
    expect(page()).toContain("PostHog");
    vi.stubEnv("POSTHOG_PROJECT_KEY", "");
    expect(page()).not.toContain("PostHog");
  });
  it("holds: no PostHog script or address in anything the browser loads", () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    for (const f of files("src").filter((x) => /\.tsx?$/.test(x))) if (/^"use client"/m.test(readFileSync(f, "utf8"))) expect(readFileSync(f, "utf8"), f).not.toMatch(/posthog/i);
    expect(readFileSync("package.json", "utf8")).not.toMatch(/posthog/i);
  });
});
