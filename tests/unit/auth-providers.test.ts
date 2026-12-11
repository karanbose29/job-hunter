import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { isProvider, providersFromSettings } from "@/lib/auth-providers";

describe("sign-in providers", () => {
  it("shows only providers switched on in Supabase, in our order", () => {
    expect(providersFromSettings({ external: { linkedin_oidc: true, google: true, github: true, email: true } })).toEqual(["google", "linkedin_oidc"]);
    expect(providersFromSettings({ external: { google: false, linkedin_oidc: true } })).toEqual(["linkedin_oidc"]);
    expect(providersFromSettings({ external: { linkedin: true } })).toEqual([]);
  });

  it("shows none when the settings are missing or malformed", () => {
    expect(providersFromSettings(null)).toEqual([]);
    expect(providersFromSettings({})).toEqual([]);
    expect(providersFromSettings({ external: { google: "true" } })).toEqual([]);
  });

  it("accepts only our provider ids", () => {
    expect(isProvider("google")).toBe(true);
    expect(isProvider("github")).toBe(false);
    expect(isProvider("toString")).toBe(false);
    expect(isProvider(undefined)).toBe(false);
  });
});
