import { afterEach, describe, expect, it } from "vitest";
import { digestSubject, digestTotal, EMPTY_DIGEST, renderDigestEmail, withoutJobs, type Digest } from "@/lib/alerts/digest";
import { resendSender } from "@/lib/alerts/email";
import { GET } from "@/app/api/cron/alerts/route";

const d: Digest = {
  ...EMPTY_DIGEST("2026-12-12"),
  tasks: { count: 2, overdue: 1, items: [
    { id: "t1", title: "Send <script> CV", due_on: "2026-12-10", job_id: "j1", job_title: "PM", company: "Acme & Co" },
    { id: "t2", title: "Call Priya", due_on: "2026-12-12", job_id: null, job_title: null, company: null },
  ] },
  follow_ups: { count: 23, items: Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, job_id: `j${i}`, title: `Role ${i}`, company: "Kite", follow_up_from: "2026-12-01" })) },
  jobs: { count: 1, items: [{ id: "f1", title: "Analyst", company: "Ramp", location: "Remote", match_level: "partly" }] },
};
const opts = { appUrl: "https://job-hunter.tech", unsubscribeUrl: "https://job-hunter.tech/unsubscribe?t=abc", frequency: "weekly" as const };

describe("B4 digest email", () => {
  it("summarises in the subject and counts every section", () => {
    expect(digestSubject(d)).toBe("Job Hunter: 2 tasks due, 23 follow-ups, 1 new matching job");
    expect(digestTotal(d)).toBe(26);
    expect(digestTotal(withoutJobs(d))).toBe(25);
  });

  it("escapes candidate text in HTML, links to the app, and always offers a way to stop", () => {
    const m = renderDigestEmail(d, opts);
    expect(m.html).toContain("Send &lt;script&gt; CV (PM, Acme &amp; Co), overdue since 2026-12-10");
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain('href="https://job-hunter.tech/jobs/j1"');
    expect(m.html).toContain("Stop these emails");
    expect(m.text).toContain("Stop these emails: https://job-hunter.tech/unsubscribe?t=abc");
    expect(m.text).toContain("…and 3 more");
    expect(m.text).toContain("Analyst, Ramp, Remote (partly matches)");
    expect(m.text).not.toContain("Did you submit these?");
    expect(m.text).toContain("never applies or sends messages for you");
  });
});

describe("B4 email sender", () => {
  it("sends through Resend with one-click unsubscribe headers, and never echoes the recipient on failure", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = resendSender("re_test", (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch);
    const mail = { to: "asha@example.com", subject: "S", text: "T", html: "<p>H</p>", unsubscribeUrl: "u", oneClickUrl: "https://job-hunter.tech/unsubscribe/one-click?t=abc" };
    expect(await ok(mail)).toEqual({ ok: true });
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer re_test");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ from: "Job Hunter <hello@job-hunter.tech>", to: ["asha@example.com"], headers: { "List-Unsubscribe": "<https://job-hunter.tech/unsubscribe/one-click?t=abc>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
    const bad = resendSender("re_test", (async () => new Response("asha@example.com rejected", { status: 422 })) as unknown as typeof fetch);
    expect(await bad(mail)).toEqual({ ok: false, error: "Email service answered 422" });
    const down = resendSender("re_test", (async () => { throw new Error("asha@example.com"); }) as unknown as typeof fetch);
    expect(await down(mail)).toEqual({ ok: false, error: "Email service unreachable" });
  });
});

describe("B4 scheduled endpoint", () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const call = (auth?: string) => GET(new Request("https://job-hunter.tech/api/cron/alerts", { headers: auth ? { authorization: auth } : {} }));

  it("refuses without the right secret, and does nothing while email is off", async () => {
    process.env.CRON_SECRET = "s".repeat(40);
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    process.env.ALERTS_EMAIL_ENABLED = "";
    const res = await call(`Bearer ${"s".repeat(40)}`);
    expect(await res.json()).toEqual({ ok: true, off: true });
    process.env.CRON_SECRET = "short";
    expect((await call("Bearer short")).status).toBe(401);
  });
});

describe("Scheduled board checks endpoint", () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  it("refuses without the secret, and does nothing while job discovery is off", async () => {
    const { GET: boards } = await import("@/app/api/cron/boards/route");
    process.env.CRON_SECRET = "s".repeat(40);
    expect((await boards(new Request("https://job-hunter.tech/api/cron/boards"))).status).toBe(401);
    process.env.JOB_SOURCES_ENABLED = "";
    const res = await boards(new Request("https://job-hunter.tech/api/cron/boards", { headers: { authorization: `Bearer ${"s".repeat(40)}` } }));
    expect(await res.json()).toEqual({ ok: true, off: true });
  });
});
