/**
 * The privacy notice and terms against what the app does. Names come from the code, so adding an
 * AI provider or a job source without telling candidates fails here.
 */
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import { PROVIDERS, PROVIDER_INFO } from "@/lib/ai/providers";
import { CHANNELS } from "@/lib/sources/channels";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const privacy = text(renderToStaticMarkup(await PrivacyPage()));
const terms = text(renderToStaticMarkup(await TermsPage()));

describe("the privacy notice", () => {
  it("names every AI provider a key can be connected for, and when anything is sent", () => {
    for (const p of PROVIDERS) expect(privacy).toContain(PROVIDER_INFO[p].label.replace(/ \(.*\)$/, ""));
    expect(privacy).toContain("encrypted at rest in Supabase Vault");
    expect(privacy).toContain("unless you connect your own key and ask us");
    expect(privacy).toContain("the stored key is deleted straight away");
  });

  it("names every place jobs are read from", () => {
    // The job-board services the database accepts, from the migration that lists them.
    const sql = readdirSync("supabase/migrations").map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
    const boards = [...sql.matchAll(/provider\s+text not null check \(provider in \(([^)]*'greenhouse'[^)]*)\)\)/g)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]));
    expect(boards).toContain("smartrecruiters");
    for (const b of boards) expect(privacy.toLowerCase()).toContain(b);
    for (const c of CHANNELS) expect(privacy).toContain(c.site);
  });

  it("describes the extension the manifest allows: access on a click only", () => {
    const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
    expect(manifest).not.toHaveProperty("content_scripts");
    expect(manifest.host_permissions.join()).not.toMatch(/all_urls|\*:\/\/|linkedin|naukri/);
    expect(privacy).toContain("only after you click");
    expect(privacy).toContain("does not fill in or submit forms");
  });
});

it("both pages say the candidate submits, and neither offers retired email forwarding", () => {
  expect(privacy).toContain("We never submit an application for you");
  expect(terms).toContain("It never submits an application.");
  for (const page of [privacy, terms]) {
    expect(page).toMatch(/do not scrape LinkedIn, Naukri/);
    expect(page).toMatch(/never ask for (or store )?your password/);
    expect(page).not.toMatch(/inbound|forward (your|job|alert)/i);
  }
});

describe("emails, offers and recordings", () => {
  it("says what we email, that partners get no personal data, and how to unsubscribe", () => {
    expect(privacy).toContain("Offers from our partners");
    expect(privacy).toContain("we do not give partners your email address, CV, profile or any other personal data");
    expect(privacy).toContain("unsubscribe link that stops them in one click");
    expect(terms).toContain("Partners do not get your personal data from us");
  });

  it("mentions PostHog and its identifier only while recording is switched on", async () => {
    expect(privacy).not.toContain("PostHog");
    expect(privacy).toContain("The only cookies keep you signed in.");
    process.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    try {
      const on = text(renderToStaticMarkup(await PrivacyPage()));
      expect(on).toContain("we hide everything you type");
      expect(on).toContain("PostHog stores an identifier in your browser");
      expect(on).not.toContain("The only cookies keep you signed in.");
    } finally {
      delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
    }
  });
});
