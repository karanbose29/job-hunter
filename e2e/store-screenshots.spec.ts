import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { chromium, expect, test, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import sharp from "sharp";
import { env, newUser } from "./helpers";

// Chrome Web Store screenshots (1280 x 800): a job page on the left and the real side panel on
// the right, as Chrome shows them. Every person, company and job here is invented.
//   STORE_SHOTS=1 npx playwright test e2e/store-screenshots.spec.ts
// Writes dist/store-screenshots/*.png. Skipped in normal test runs.
test.skip(!process.env.STORE_SHOTS, "Only when making store screenshots (STORE_SHOTS=1).");

const port = process.env.E2E_PORT ?? "3000";
const APP = `http://localhost:${port}`;
const OUT = "dist/store-screenshots";
const W = 1280, H = 800, PANEL = 400;
const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts);

const jobUrl = "http://careers.acmepay.example/jobs/senior-product-manager";
const otherUrl = "http://jobs.kitefinance.example/roles/product-lead-payments";

const page = (title: string, company: string, place: string, body: string) => `<!doctype html><html><head><title>${title} | ${company} Careers</title>
<style>
  body{margin:0;font-family:-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d2433;background:#f6f7f9}
  header{background:#fff;border-bottom:1px solid #e3e6ea;padding:18px 40px;font-weight:700;font-size:18px}
  header span{color:#2f6fed}
  main{max-width:720px;margin:32px 40px;background:#fff;border:1px solid #e3e6ea;border-radius:10px;padding:32px}
  h1{margin:0 0 6px;font-size:28px} .meta{color:#5b6475;margin-bottom:20px}
  .apply{display:inline-block;background:#2f6fed;color:#fff;padding:10px 18px;border-radius:6px;font-weight:600;margin-bottom:24px}
  h2{font-size:17px;margin:22px 0 8px} p,li{line-height:1.55;font-size:15px}
</style></head><body><header><span>●</span> ${company} Careers</header><main>
<h1>${title}</h1><div class="meta">${company} · ${place} · Full time</div><div class="apply">Apply now</div>${body}</main></body></html>`;

const ACME = page("Senior Product Manager", "Acme Pay", "Bengaluru, India",
  `<h2>About the role</h2><p id="about">Own the merchant onboarding roadmap for India's fastest-growing small businesses. You will work with engineering, design and risk to cut onboarding time from days to minutes.</p>
   <h2>What you will do</h2><ul><li>Set the onboarding strategy and measure it with clear goals</li><li>Run discovery with merchants across Tier 1 and Tier 2 cities</li><li>Ship KYC and activation improvements with a team of 8 engineers</li></ul>
   <h2>What you bring</h2><ul><li>5+ years in product management, ideally in payments or fintech</li><li>Comfort with data: SQL and experiment design</li></ul>`);
const KITE = page("Product Lead, Payments", "Kite Finance", "Remote, India",
  `<h2>About the role</h2><p id="about">Lead the payments product line for Kite Finance's lending app: UPI collections, autopay mandates and refunds. You will set the roadmap, work with partner banks and grow a team of two product managers.</p>
   <h2>You will</h2><ul><li>Own collections success rate and cost per transaction</li><li>Work with partner banks and NPCI rules</li><li>Hire and coach product managers</li></ul>`);

let dir: string;
let context: BrowserContext;
let cdp: CDPSession;
let id: string;
let board: http.Server;

test.beforeAll(async () => {
  board = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(req.headers.host?.startsWith("jobs.kitefinance") ? KITE : ACME);
  });
  await new Promise<void>((done) => board.listen(0, "127.0.0.1", done));
  dir = mkdtempSync(join(tmpdir(), "jh-shots-"));
  const extension = join(dir, "extension");
  cpSync("extension", extension, { recursive: true });
  for (const f of ["manifest.json", "lib.js"]) writeFileSync(join(extension, f), readFileSync(join(extension, f), "utf8").replaceAll("localhost:3000", `localhost:${port}`));
  context = await chromium.launchPersistentContext(join(dir, "profile"), {
    channel: "chromium", headless: true, viewport: { width: W - PANEL, height: H },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--enable-unsafe-extension-debugging",
      `--host-resolver-rules=MAP *.example 127.0.0.1:${(board.address() as AddressInfo).port}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  id = new URL(worker.url()).host;
  cdp = await context.browser()!.newBrowserCDPSession();
  await worker.evaluate(() => (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome.storage.local.set({ site: "local" }));
  mkdirSync(OUT, { recursive: true });
});
test.afterAll(async () => {
  await context?.close();
  board?.close();
  rmSync(dir, { recursive: true, force: true });
});

async function clickIcon(url: string) {
  const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
  const tab = targetInfos.find((t) => t.url === url)!;
  await cdp.send("Extensions.triggerAction" as never, { id, targetId: tab.targetId } as never);
}

/** The side panel itself, opened as a page the size Chrome gives it, so it can be photographed. */
async function panelPage(): Promise<Page> {
  const p = await context.newPage();
  await p.setViewportSize({ width: PANEL, height: H });
  await p.goto(`chrome-extension://${id}/sidepanel.html`);
  return p;
}

/** Job page on the left, side panel on the right, with a thin divider, like Chrome. */
async function compose(name: string, left: Buffer, right: Buffer) {
  const divider = await sharp({ create: { width: 1, height: H, channels: 4, background: "#c9ced6" } }).png().toBuffer();
  const img = await sharp({ create: { width: W, height: H, channels: 4, background: "#ffffff" } })
    .composite([{ input: left, left: 0, top: 0 }, { input: right, left: W - PANEL, top: 0 }, { input: divider, left: W - PANEL, top: 0 }])
    .flatten({ background: "#ffffff" }).removeAlpha().png().toBuffer(); // the store refuses PNGs with alpha
  writeFileSync(join(OUT, name), img);
}

test("store screenshots", async () => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  const user_id = (await client.auth.signInWithPassword(u)).data.user!.id;
  const pv = (await admin.from("profile_versions").insert({ user_id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {}, data: { full_name: "Asha Example", facts: [] } }).select("id").single()).data!;
  const add = async (title: string, company: string, url: string) => {
    const r = await client.rpc("add_job", { p_title: title, p_company: company, p_location: null, p_source_url: url, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
    expect(r.error).toBeNull();
    expect((await client.rpc("move_application", { p_application_id: r.data.application.id, p_stage: "preparing", p_outcome: null, p_note: null })).error).toBeNull();
    return r.data.job.id as string;
  };
  const doc = (job_id: string, kind: string, content: object) => ({ user_id, job_id, profile_version_id: pv.id, kind, origin: "manual", status: "approved", approved_at: new Date().toISOString(), content });
  const acme = await add("Senior Product Manager", "Acme Pay", jobUrl);
  const other = await add("Growth Product Manager", "Lumen Retail", "https://jobs.example.com/growth-pm");
  expect((await admin.from("document_versions").insert([
    doc(other, "cover_letter", { text: "Dear Lumen Retail team,\n\nI'd love to bring my experience growing activation for small merchants to your growth team.", fact_ids: [], checks: [] }),
    doc(acme, "cover_letter", { fact_ids: [], checks: [], text:
      "Dear Acme Pay team,\n\nI'm applying for the Senior Product Manager role. At my current company I led merchant onboarding for 40,000 small businesses and cut the time to first payment from four days to under one, by redesigning KYC with our risk team.\n\nI'd bring the same mix of merchant research, clear goals and close work with engineering to your onboarding roadmap.\n\nBest regards,\nAsha Example" }),
    doc(acme, "cv_wording", { fact_ids: [], checks: [], accepted: [0, 1], items: [
      { proposed: "Led merchant onboarding for 40,000 small businesses; cut time to first payment from 4 days to under 1." },
      { proposed: "Ran 30+ merchant interviews a quarter across Tier 1 and Tier 2 cities to set the onboarding roadmap." },
    ] }),
  ])).error).toBeNull();
  expect((await client.from("saved_answers").insert([
    { user_id, question: "Current CTC", answer: "24 LPA", confidence: "verified" },
    { user_id, question: "Expected CTC", answer: "30 LPA", confidence: "verified" },
    { user_id, question: "Notice period", answer: "30 days", confidence: "verified" },
    { user_id, question: "Willing to relocate to Bengaluru?", answer: "Yes", confidence: "verified" },
  ])).error).toBeNull();

  const app = await context.newPage();
  await app.goto(`${APP}/login`);
  await app.getByLabel("Email").fill(u.email);
  await app.getByLabel("Password").fill(u.password);
  await app.getByRole("button", { name: "Sign in" }).click();
  await expect(app).toHaveURL(/\/dashboard/);

  // 1. Applying: the package for the job in front, ready to copy.
  const panel = await panelPage();
  const job = await context.newPage();
  await job.goto(jobUrl);
  await clickIcon(jobUrl);
  await panel.reload();
  await expect(panel.getByText("This page")).toBeVisible();
  const acmeCard = panel.getByRole("button", { name: /Senior Product Manager/ });
  if ((await acmeCard.getAttribute("aria-expanded")) !== "true") await acmeCard.click();
  await expect(acmeCard).toHaveAttribute("aria-expanded", "true");
  await compose("1-apply.png", await job.screenshot(), await panel.screenshot());

  // 2. Copying an answer into the form.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await panel.getByRole("button", { name: "Copy Tailored cover note" }).click();
  await expect(panel.getByText("Copied!")).toBeVisible();
  await compose("2-copied.png", await job.screenshot(), await panel.screenshot());

  // 3. Saving a new job from its page.
  const kite = await context.newPage();
  await kite.goto(otherUrl);
  await clickIcon(otherUrl);
  await panel.reload();
  await expect(panel.getByText("Product Lead, Payments | Kite Finance Careers")).toBeVisible();
  await expect(panel.getByRole("heading", { name: /Ready to apply/ })).toContainText("2");
  await compose("3-save.png", await kite.screenshot(), await panel.screenshot());
});
