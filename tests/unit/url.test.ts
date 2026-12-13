import { describe, expect, it } from "vitest";
import { cleanJobLink, safeEmployerUrl, safeFeedUrl, unwrapRedirect } from "@/lib/url";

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

describe("links in feeds", () => {
  it("unwraps Google redirects, encoded or not", () => {
    expect(unwrapRedirect("https://www.google.com/url?rct=j&sa=t&url=https://jobs.lever.co/acme/1&ct=ga&cd=x&usg=y")).toBe("https://jobs.lever.co/acme/1");
    expect(unwrapRedirect("https://www.google.com/url?sa=t&url=https%3A%2F%2Facme.example%2Fjobs%3Fid%3D7%26team%3Dpm&usg=y")).toBe("https://acme.example/jobs?id=7&team=pm");
    expect(unwrapRedirect("https://www.google.co.in/url?q=https://acme.example/jobs/2")).toBe("https://acme.example/jobs/2");
    expect(unwrapRedirect("https://acme.example/url?url=https://other.example/")).toBe("https://acme.example/url?url=https://other.example/");
    expect(unwrapRedirect("https://google.evil.example/url?url=https://other.example/")).toBe("https://google.evil.example/url?url=https://other.example/");
  });

  it("removes tracking but keeps what identifies the job", () => {
    expect(cleanJobLink("https://acme.example/careers?gh_jid=42&utm_source=rss&UTM_Medium=feed&trk=abc&refId=9&trackingId=z#apply")).toBe("https://acme.example/careers?gh_jid=42");
  });

  it.each([
    "http://acme.example/jobs/1", "javascript:alert(1)", "https://127.0.0.1/x", "not a link",
    "https://www.google.com/url?url=javascript:alert(1)", "https://www.google.com/url?url=https://10.0.0.1/x", "https://www.google.com/url?sa=t",
  ])("drops %s", (u) => expect(cleanJobLink(u)).toBe(""));
});

describe("feed addresses", () => {
  it("accepts Google Alert and other public https feeds", () => {
    const alert = "https://www.google.com/alerts/feeds/01234567890123456789/9876543210987654321";
    expect(safeFeedUrl(` ${alert} `)).toEqual({ ok: true, url: alert });
    expect(safeFeedUrl("https://jobs.example.com:443/feed.xml#top")).toEqual({ ok: true, url: "https://jobs.example.com/feed.xml" });
  });

  it.each([
    "", "http://www.google.com/alerts/feeds/1/2", "file:///etc/passwd", "ftp://example.com/feed", "feed://example.com/rss",
    "https://localhost/feed", "https://localhost./feed", "https://api.localhost/feed", "https://printer.local/feed", "https://db.internal/feed", "https://intranet/feed",
    "https://127.0.0.1/feed", "https://2130706433/feed", "https://0x7f.1/feed", "https://0177.0.0.1/feed", "https://10.1.2.3/feed", "https://172.20.0.1/feed",
    "https://192.168.0.1/feed", "https://169.254.169.254/latest/meta-data", "https://100.64.0.1/feed", "https://8.8.8.8/feed",
    "https://[::1]/feed", "https://[fd00::1]/feed", "https://[fe80::1]/feed", "https://[::ffff:127.0.0.1]/feed",
    "https://example.com:8443/feed", "https://example.com:22/feed", "https://user:pass@example.com/feed",
    "https://news.google.com/rss/search?q=jobs", "https://www.linkedin.com/jobs/feed", "https://www.naukri.com/rss", "https://remotive.com/feed",
  ])("refuses %s", (u) => expect(safeFeedUrl(u).ok).toBe(false));
});
