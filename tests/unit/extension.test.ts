/** The Chrome extension's manifest and helpers, and who may call the endpoints behind its side panel. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getUser = vi.hoisted(() => vi.fn());
const load = vi.hoisted(() => vi.fn());
const mark = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser } }) }));
vi.mock("@/lib/services/extension", async (original) => ({ ...(await original<typeof import("@/lib/services/extension")>()), loadExtensionData: load }));
vi.mock("@/lib/services/hunt-page", async (original) => ({ ...(await original<typeof import("@/lib/services/hunt-page")>()), markApplied: mark }));

import { POST } from "@/app/api/extension/mark-applied/route";
import { GET } from "@/app/api/extension/ready-packages/route";
import { EXTENSION_ORIGINS, sameOriginOrExtension, storeExtensionOrigin } from "@/lib/same-origin";
import { copyableAnswers } from "@/lib/services/extension";
import type { SavedAnswer } from "@/lib/services/prep";
import { UserError } from "@/lib/services/types";
import { readShared } from "@/lib/share";
import { matchPackage, offLimits, readPage, shareUrl } from "../../extension/lib.js";

const USER = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const OURS = EXTENSION_ORIGINS[0];
const get = (headers: Record<string, string> = {}) => GET(new Request("https://job-hunter.test/api/extension/ready-packages", { headers: { host: "job-hunter.test", ...headers } }));
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new Request("https://job-hunter.test/api/extension/mark-applied", {
  method: "POST", headers: { host: "job-hunter.test", "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
}));

beforeEach(() => {
  vi.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: USER } } });
  load.mockResolvedValue({ packages: [] });
});

describe("the endpoints", () => {
  it("answer our extension and our own pages, and nothing else", async () => {
    for (const origin of [OURS, "https://job-hunter.test"]) {
      const res = await get({ origin });
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect((await post({ jobId: JOB }, { origin })).status).toBe(200);
    }
    expect(mark).toHaveBeenCalledWith(expect.objectContaining({ userId: USER }), JOB);
    vi.clearAllMocks();
    for (const origin of ["https://elsewhere.test", "null", "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", `${OURS}.evil.test`]) {
      expect((await get({ origin })).status).toBe(403);
      expect((await post({ jobId: JOB }, { origin })).status).toBe(403);
    }
    expect(load).not.toHaveBeenCalled();
    expect(mark).not.toHaveBeenCalled();
  });

  it("need a signed-in candidate", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await get({ origin: OURS })).status).toBe(401);
    expect((await post({ jobId: JOB }, { origin: OURS })).status).toBe(401);
    expect(load).not.toHaveBeenCalled();
    expect(mark).not.toHaveBeenCalled();
  });

  it("refuse malformed calls, explain a moved card and hide unexpected errors", async () => {
    expect((await post("a=1", { "content-type": "application/x-www-form-urlencoded" })).status).toBe(415);
    for (const bad of ["not json", {}, { jobId: "nope" }]) expect((await post(bad)).status).toBe(400);
    mark.mockRejectedValueOnce(new UserError("That job has moved on. Find it on Track."));
    const moved = await post({ jobId: JOB });
    expect([moved.status, (await moved.json()).error]).toEqual([409, "That job has moved on. Find it on Track."]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    mark.mockRejectedValueOnce(new Error("database detail"));
    load.mockRejectedValueOnce(new Error("database detail"));
    for (const res of [await post({ jobId: JOB }), await get()]) {
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain("database detail");
    }
  });
});

it("offers only finished, confirmed answers, pay and notice first", () => {
  const a = (question: string, answer: string, confidence: SavedAnswer["confidence"] = "verified"): SavedAnswer =>
    ({ id: question, question, answer, fact_ids: [], confidence, created_at: "", updated_at: "" });
  expect(copyableAnswers([
    a("Are you willing to relocate?", "Yes"), a("What is your notice period?", "30 days"), a("Expected CTC", "30 LPA"), a("Current CTC", "24 LPA"),
    a("Why us?", "[In your own words.]"), a("Portfolio", " "), a("Built flows?", "Yes", "inferred"),
  ])).toEqual({
    answers: [["Current CTC", "24 LPA"], ["Expected CTC", "30 LPA"], ["What is your notice period?", "30 days"], ["Are you willing to relocate?", "Yes"]].map(([question, answer]) => ({ question, answer })),
    answersToFinish: 3,
  });
});

describe("the manifest", () => {
  const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
  it("asks only for access on click, and for Job Hunter itself", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions.sort()).toEqual(["activeTab", "contextMenus", "scripting", "sidePanel", "storage"]);
    expect(manifest.host_permissions).toEqual(["https://job-hunter.tech/*", "http://localhost:3000/*"]);
    expect(manifest).not.toHaveProperty("content_scripts");
    expect(manifest).not.toHaveProperty("optional_host_permissions");
  });
  it("has the id the endpoints accept", () => {
    const hex = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32);
    const id = [...hex].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join("");
    expect(EXTENSION_ORIGINS).toContain(`chrome-extension://${id}`);
  });
});

describe("the Chrome Web Store copy", () => {
  const req = (origin: string) => new Request("https://job-hunter.tech/api/extension/ready-packages", { headers: { origin, host: "job-hunter.tech" } });
  it("is accepted only with the id set in CHROME_STORE_EXTENSION_ID", () => {
    const store = "abcdefghijklmnopabcdefghijklmnop";
    expect(storeExtensionOrigin(store)).toBe(`chrome-extension://${store}`);
    for (const bad of ["", "   ", "short", "qrstuvwxyzqrstuvwxyzqrstuvwxyzqr", `${store}x`]) expect(storeExtensionOrigin(bad)).toBeNull();

    const was = process.env.CHROME_STORE_EXTENSION_ID;
    try {
      delete process.env.CHROME_STORE_EXTENSION_ID;
      expect(sameOriginOrExtension(req(`chrome-extension://${store}`))).toBe(false);
      process.env.CHROME_STORE_EXTENSION_ID = store;
      expect(sameOriginOrExtension(req(`chrome-extension://${store}`))).toBe(true);
      expect(sameOriginOrExtension(req("chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba"))).toBe(false);
      expect(sameOriginOrExtension(req(EXTENSION_ORIGINS[0]))).toBe(true);
    } finally {
      if (was === undefined) delete process.env.CHROME_STORE_EXTENSION_ID; else process.env.CHROME_STORE_EXTENSION_ID = was;
    }
  });

  it("is built without the dev key, localhost or the Local Dev choice, with a padded store icon", async () => {
    const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
    execFileSync("node", ["scripts/pack-extension.mjs"]);
    const zip = unzipSync(readFileSync(`dist/job-hunter-extension-${manifest.version}.zip`));
    const text = (f: string) => new TextDecoder().decode(zip[f]);
    const built = JSON.parse(text("manifest.json"));
    expect(built).not.toHaveProperty("key");
    expect(built.host_permissions).toEqual(["https://job-hunter.tech/*"]);
    expect(built.permissions).toEqual(manifest.permissions);
    expect(built.version).toBe(manifest.version);
    expect(text("lib.js")).not.toContain("localhost");
    expect(text("sidepanel.html")).not.toContain("localhost");
    // Every picture the panel shows is in the zip (1.0.4 left out the logo).
    for (const [, src] of text("sidepanel.html").matchAll(/src="([^"]+)"/g)) expect(Object.keys(zip)).toContain(src);
    expect(Object.keys(zip).sort()).toEqual(["background.js", "icons/icon-128.png", "icons/icon-16.png", "icons/icon-48.png", "icons/mark.svg", "lib.js", "manifest.json", "sidepanel.css", "sidepanel.html", "sidepanel.js"]);
    // The icon's corners and its 16 px border are transparent.
    const { data, info } = await sharp(Buffer.from(zip["icons/icon-128.png"])).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([128, 128]);
    const alpha = (x: number, y: number) => data[(y * 128 + x) * 4 + 3];
    expect([alpha(0, 0), alpha(64, 10), alpha(10, 64), alpha(64, 117)]).toEqual([0, 0, 0, 0]);
    expect(alpha(64, 64)).toBe(255);
  });
});

describe("the helpers", () => {
  it("build a share address the app reads back, short enough to survive signing in", () => {
    const long = "उत्पाद प्रबंधक 😀 ".repeat(500);
    const url = new URL(shareUrl("https://job-hunter.tech", { url: "https://jobs.example.com/1?a=b&c=d", title: "Data Analyst - Acme Pay", text: long }));
    expect(url.href.length).toBeLessThanOrEqual(6000);
    const q = Object.fromEntries(url.searchParams);
    expect(long.startsWith(q.text.slice(0, -2))).toBe(true);
    expect(readShared(q)).toMatchObject({ title: "Data Analyst", company: "Acme Pay", source_url: "https://jobs.example.com/1?a=b&c=d", description: q.text.trim() });
  });

  it("keep AI chats, Job Hunter and Chrome's own pages off limits", () => {
    for (const url of ["https://chatgpt.com/c/1", "https://www.chatgpt.com/", "https://claude.ai/new", "https://gemini.google.com/app", "https://job-hunter.tech/hunt", "chrome://settings", "file:///cv.html", undefined]) expect(offLimits(url)).toBe(true);
    for (const url of ["https://www.linkedin.com/jobs/view/1", "https://www.naukri.com/job", "https://notclaude.ai/jobs", "https://careers.google.com/jobs"]) expect(offLimits(url)).toBe(false);
  });

  it("match the page in front to its package by job, then by site", () => {
    const packages = [
      { id: "li-1", external_url: "https://www.linkedin.com/jobs/view/4011111111/" },
      { id: "li-2", external_url: "https://www.linkedin.com/jobs/view/4022222222/" },
      { id: "acme", external_url: "https://careers.acme.example/roles/product-lead" },
      { id: "none", external_url: null },
    ];
    expect(matchPackage(packages, "https://www.linkedin.com/jobs/search/?currentJobId=4022222222")).toEqual({ id: "li-2", how: "page" });
    expect(matchPackage(packages, "https://in.linkedin.com/jobs/view/4022222222")).toBeNull();
    expect(matchPackage(packages, "https://linkedin.com/feed")).toEqual({ id: "li-1", how: "site" });
    expect(matchPackage(packages, "https://careers.acme.example/roles/product-lead/apply")).toEqual({ id: "acme", how: "page" });
    expect(matchPackage(packages, "https://careers.acme.example/roles/product-leader")).toEqual({ id: "acme", how: "site" });
    for (const other of ["https://elsewhere.example/", "chrome://extensions", undefined]) expect(matchPackage(packages, other)).toBeNull();
  });
});

describe("reading the page on click", () => {
  // A tiny stand-in for the page: readPage only uses these.
  function page({ selection = "", ld = [] as string[], boxes = {} as Record<string, string> }) {
    vi.stubGlobal("getSelection", () => selection);
    vi.stubGlobal("location", { href: "https://www.naukri.com/job-listings-vp-hardlines-123456" });
    vi.stubGlobal("DOMParser", class { parseFromString(html: string) { return { body: { textContent: html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&") } }; } });
    vi.stubGlobal("document", {
      title: "VP Hardlines - Unicorn Ecomm Startup - 12 to 18 years - Bengaluru",
      querySelectorAll: () => ld.map((textContent) => ({ textContent })),
      querySelector: (sel: string) => (sel in boxes ? { innerText: boxes[sel] } : null),
    });
  }
  const long = "Own the hardlines category P&L across home and kitchen. ".repeat(6);

  it("sends what the candidate selected, first", async () => {
    page({ selection: "  Lead the category  ", ld: [JSON.stringify({ "@type": "JobPosting", description: long })] });
    expect(readPage().text).toBe("Lead the category");
    vi.unstubAllGlobals();
  });

  it("otherwise takes the description from the page's job listing data, as plain text", async () => {
    page({ ld: ["not json", JSON.stringify({ "@graph": [{ "@type": "Organization" }, { "@type": "JobPosting", description: "<p>Own the P&amp;L.</p><ul><li>12+ years in retail</li></ul>" }] })] });
    const r = readPage();
    expect(r.text).toBe("Own the P&L.\n• 12+ years in retail");
    expect(r.title).toMatch(/^VP Hardlines/);
    expect(r).toMatchObject({ company: "", place: "" });
    vi.unstubAllGlobals();
  });

  it("takes the employer and towns from the listing data, but not a job board or a confidential employer", () => {
    const posting = (org: unknown) => JSON.stringify({ "@type": "JobPosting", description: long, hiringOrganization: org, jobLocation: [{ address: { addressLocality: "New Delhi" } }, { address: { addressLocality: "Mumbai" } }], jobLocationType: "TELECOMMUTE" });
    page({ ld: [posting({ "@type": "Organization", name: "Orbit Retail" })] });
    expect(readPage()).toMatchObject({ company: "Orbit Retail", place: "New Delhi, Mumbai, Remote" });
    page({ ld: [posting({ name: "Confidential" })] });
    expect(readPage().company).toBe("");
    page({ ld: [posting("Naukri.com")] });
    expect(readPage().company).toBe("");
    const q = Object.fromEntries(new URL(shareUrl("https://job-hunter.tech", { url: "https://www.naukri.com/job-listings-x-1", title: "VP", text: "", company: "Orbit Retail", place: "Mumbai" })).searchParams);
    expect(q).toMatchObject({ company: "Orbit Retail", place: "Mumbai" });
    expect(new URL(shareUrl("https://job-hunter.tech", { url: "https://x.example/1", title: "VP", text: "" })).searchParams.has("company")).toBe(false);
    // The job's title read off the page goes as "role", and the share page prefers it to the tab title.
    const li = Object.fromEntries(new URL(shareUrl("https://job-hunter.tech", { url: "https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4123456789", title: "Top job picks for you | LinkedIn", text: "", role: "Senior Product Manager", company: "Saffron Pay" })).searchParams);
    expect(readShared(li)).toMatchObject({ title: "Senior Product Manager", company: "Saffron Pay" });
    vi.unstubAllGlobals();
  });

  it("falls back to a known description box, and sends nothing when there is none", async () => {
    page({ boxes: { "[class*='dang-inner-html']": long } });
    expect(readPage().text).toBe(long.trim());
    page({ boxes: { "#job-details": "Too short to be a description." } });
    expect(readPage().text).toBe("");
    vi.unstubAllGlobals();
  });
});
