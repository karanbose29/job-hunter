import { describe, expect, it } from "vitest";
import { safeEmployerUrl } from "@/lib/url";

describe("employer links", () => {
  it("accepts normal https links", () => {
    expect(safeEmployerUrl("https://boards.greenhouse.io/acme/jobs/123")).toEqual({ ok: true, url: "https://boards.greenhouse.io/acme/jobs/123" });
  });
  it.each([
    "javascript:alert(1)", "file:///etc/passwd", "http://localhost:3000", "http://127.0.0.1/admin", "http://10.0.0.5",
    "http://192.168.1.1", "http://169.254.169.254/latest/meta-data", "https://user:pass@example.com", "http://intranet", "not a url",
  ])("rejects %s", (u) => {
    expect(safeEmployerUrl(u).ok).toBe(false);
  });
});
