import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { resendBatch } = await import("@/lib/alerts/email");

const mail = (to: string) => ({ to, subject: "s", text: "t", html: "h" });

describe("resendBatch", () => {
  it("sends every email in one request to the batch endpoint, without unsubscribe headers", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await resendBatch("k", [mail("a@x.co"), mail("b@x.co")], fetcher as unknown as typeof fetch)).toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails/batch");
    const body = JSON.parse(String(init.body));
    expect(body.map((m: { to: string[] }) => m.to[0])).toEqual(["a@x.co", "b@x.co"]);
    expect(body[0].from).toBe("Job Hunter <hello@job-hunter.tech>");
    expect(body[0].headers).toBeUndefined();
  });
  it("reports the status code, never the recipients", async () => {
    const fetcher = vi.fn(async () => new Response("quota", { status: 429 }));
    expect(await resendBatch("k", [mail("a@x.co")], fetcher as unknown as typeof fetch)).toEqual({ ok: false, error: "Email service answered 429" });
  });
  it("sends nothing for an empty list and refuses more than 100", async () => {
    const fetcher = vi.fn();
    expect(await resendBatch("k", [], fetcher as unknown as typeof fetch)).toEqual({ ok: true });
    expect((await resendBatch("k", Array.from({ length: 101 }, (_, i) => mail(`${i}@x.co`)), fetcher as unknown as typeof fetch)).ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
