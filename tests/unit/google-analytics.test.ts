import { afterEach, describe, expect, it, vi } from "vitest";
import { gaId, gaPath } from "@/lib/analytics";

afterEach(() => vi.unstubAllEnvs());

describe("gaId", () => {
  it("is off without an id, and refuses anything that is not a GA4 measurement id", () => {
    vi.stubEnv("NEXT_PUBLIC_GA_ID", "");
    expect(gaId()).toBeNull();
    for (const bad of ["UA-12345-1", "G-", "g-abc123", "G-ABC123\"><script>", "GTM-ABC123"]) {
      vi.stubEnv("NEXT_PUBLIC_GA_ID", bad);
      expect(gaId()).toBeNull();
    }
    vi.stubEnv("NEXT_PUBLIC_GA_ID", " G-SN5S876X8Z ");
    expect(gaId()).toBe("G-SN5S876X8Z");
  });
});

describe("gaPath", () => {
  it("drops the query and fragment", () => {
    expect(gaPath("/auth/callback?code=secret&next=/dashboard")).toBe("/auth/callback");
    expect(gaPath("/reset-password#access_token=abc")).toBe("/reset-password");
    expect(gaPath("/share?title=Engineer&text=long+job+text")).toBe("/share");
    expect(gaPath("?x=1")).toBe("/");
  });
  it("replaces invite codes and record ids with placeholders", () => {
    expect(gaPath("/invite/ABCD-1234")).toBe("/invite/[code]");
    expect(gaPath("/r/ab12cd34")).toBe("/r/[code]");
    expect(gaPath("/join/friends-of-karan")).toBe("/join/[group]");
    expect(gaPath("/contacts/5b1e2f9a-1111-2222-3333-444455556666")).toBe("/contacts/[id]");
    expect(gaPath("/jobs/abc/documents/def")).toBe("/jobs/[id]/documents/[docId]");
    expect(gaPath("/jobs/abc/edit")).toBe("/jobs/[id]/edit");
    expect(gaPath("/jobs/abc")).toBe("/jobs/[id]");
  });
  it("keeps fixed pages as they are", () => {
    for (const p of ["/", "/jobs", "/jobs/new", "/contacts", "/dashboard", "/privacy"]) expect(gaPath(p)).toBe(p);
  });
});
