import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { chromium, expect, test, type BrowserContext, type CDPSession, type Worker } from "@playwright/test";
import { env, newUser } from "./helpers";

// The Chrome extension in a real Chromium, against the local app. The job page is served here;
// no outside site is opened.
const port = process.env.E2E_PORT ?? "3000";
const APP = `http://localhost:${port}`;
const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts);

let dir: string;
let context: BrowserContext;
let browser: CDPSession;
let worker: Worker;
let id: string;
let board: http.Server;
// Job Hunter refuses links to local addresses, so the local page answers to these names.
const jobUrl = "http://jobs.acme.example/jobs/product-lead";
const careersUrl = "http://jobs.acme.example/careers/analyst";
const otherUrl = "http://careers.other.example/jobs/1";

test.beforeAll(async () => {
  board = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url?.startsWith("/careers/")) return void res.end(`<title>Claims Analyst | Acme Pay</title><main><h1>Claims Analyst</h1><h2>About the role</h2><p>Join the claims team in Pune and help branches settle claims faster, with clear numbers every week.</p>
      <h2>Requirements</h2><ul><li>Build claims dashboards in Tableau for branch managers</li><li>Write SQL to answer questions from finance</li><li>Experience with Airflow pipelines and Python scripts</li></ul></main>`);
    res.end(`<title>Product Lead | Acme Pay | Careers</title><p id="about">${"Own the merchant onboarding roadmap. ".repeat(12)}</p>`);
  });
  await new Promise<void>((done) => board.listen(0, "127.0.0.1", done));
  dir = mkdtempSync(join(tmpdir(), "jh-extension-"));
  const extension = join(dir, "extension");
  cpSync("extension", extension, { recursive: true });
  // The shipped extension knows localhost:3000; this run's app may use another port.
  for (const f of ["manifest.json", "lib.js"]) writeFileSync(join(extension, f), readFileSync(join(extension, f), "utf8").replaceAll("localhost:3000", `localhost:${port}`));
  context = await chromium.launchPersistentContext(join(dir, "profile"), {
    channel: "chromium", headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--enable-unsafe-extension-debugging",
      `--host-resolver-rules=MAP *.example 127.0.0.1:${(board.address() as AddressInfo).port}`],
  });
  worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  id = new URL(worker.url()).host;
  browser = await context.browser()!.newBrowserCDPSession();
  await worker.evaluate(() => (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome.storage.local.set({ site: "local" }));
});
test.afterAll(async () => {
  await context?.close();
  board?.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Click the extension's toolbar icon on the tab showing `url`. */
async function clickIcon(url: string) {
  const { targetInfos } = await browser.send("Target.getTargets", { filter: [{ type: "tab" }] });
  const tab = targetInfos.find((t) => t.url === url)!;
  await browser.send("Extensions.triggerAction" as never, { id, targetId: tab.targetId } as never);
}

/** Run an expression in the open side panel. Playwright does not list the panel as a page. */
async function inPanel<T>(expression: string): Promise<T> {
  const { targetInfos } = await browser.send("Target.getTargets");
  const panel = targetInfos.find((t) => t.url === `chrome-extension://${id}/sidepanel.html`);
  if (!panel) throw new Error("The side panel is not open.");
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId: panel.targetId, flatten: false });
  const answer = new Promise<T>((resolve) => browser.on("Target.receivedMessageFromTarget", (e) => {
    const m = JSON.parse(e.message);
    if (e.sessionId === sessionId && m.id === 1) resolve(m.result.result.value);
  }));
  await browser.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true, userGesture: true } }) });
  const value = await answer;
  await browser.send("Target.detachFromTarget", { sessionId });
  return value;
}
const panelText = () => inPanel<string>("document.body.innerText").catch(() => "");

test("the side panel saves the page in front, and copies only approved wording", async () => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  const user_id = (await client.auth.signInWithPassword(u)).data.user!.id;
  const pv = (await admin.from("profile_versions").insert({ user_id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {}, data: { full_name: "Asha Example", skills: ["SQL", "Tableau"], facts: [{ id: "F1", kind: "experience", text: "Built claims dashboards in Tableau with SQL for branch managers" }] } }).select("id").single()).data!;
  const add = async (title: string, url: string, letter: string) => {
    const r = await client.rpc("add_job", { p_title: title, p_company: "Acme Pay", p_location: null, p_source_url: url, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
    expect(r.error).toBeNull();
    expect((await client.rpc("move_application", { p_application_id: r.data.application.id, p_stage: "preparing", p_outcome: null, p_note: null })).error).toBeNull();
    const doc = (status: string, text: string) => ({ user_id, job_id: r.data.job.id, profile_version_id: pv.id, kind: "cover_letter", origin: "manual", status, approved_at: status === "approved" ? new Date().toISOString() : null, content: { text, fact_ids: [], checks: [] } });
    expect((await admin.from("document_versions").insert([doc("approved", letter), doc("draft", "Unchecked wording")])).error).toBeNull();
    return r.data.job.id as string;
  };
  const here = await add("Product Lead", jobUrl, "My approved note <b>for Acme</b>");
  await add("Data Analyst", "https://jobs.example.com/2", "Another note");
  expect((await client.from("saved_answers").insert({ user_id, question: "Current CTC", answer: "24 LPA" })).error).toBeNull();

  const page = await context.newPage();
  await page.goto(jobUrl);

  await test.step("signed out: the panel offers to sign in", async () => {
    expect((await context.request.get(`${APP}/api/extension/ready-packages`, { maxRedirects: 0 })).status()).toBe(401);
    await clickIcon(jobUrl);
    await expect.poll(panelText).toContain("Sign in to Job Hunter");
    expect(await inPanel("document.getElementById('sign-in').href")).toBe(`${APP}/login`);
  });

  await test.step("signing in fills the open panel by itself", async () => {
    const app = await context.newPage();
    await app.goto(`${APP}/login`);
    await app.getByLabel("Email").fill(u.email);
    await app.getByLabel("Password").fill(u.password);
    await app.getByRole("button", { name: "Sign in" }).click();
    await expect(app).toHaveURL(/\/dashboard/);
    await expect.poll(panelText).toContain("Another note"); // the most recently changed application
    await app.close();
  });

  await test.step("on the job's page, its package is chosen", async () => {
    await page.bringToFront();
    await clickIcon(jobUrl);
    await expect.poll(panelText).toContain("This page"); // the chip on its card
    expect(await panelText()).toContain("Product Lead | Acme Pay | Careers"); // the page card
    const text = await panelText();
    expect(text).toContain("My approved note <b>for Acme</b>"); // shown as text, never as HTML
    expect(text).toContain("1 draft needs your approval");
    expect(text).toContain("24 LPA");
    expect(text).not.toContain("Unchecked wording");
  });

  await test.step("on a job page not yet saved, the fit shows by itself, and goes when the page changes", async () => {
    expect(await inPanel<boolean>("document.getElementById('fit').hidden")).toBe(true); // the page above is not worded like a posting
    const jobs = async () => (await client.from("jobs").select("id", { count: "exact", head: true })).count;
    const before = await jobs();
    const careers = await context.newPage();
    await careers.goto(careersUrl);
    await clickIcon(careersUrl);
    const fit = () => inPanel<string>("document.getElementById('fit').hidden ? '' : document.getElementById('fit').innerText");
    await expect.poll(fit).toMatch(/Fit: \d+%/);
    expect(await fit()).toMatch(/Your skills it asks for:[\s\S]*SQL[\s\S]*your profile does not list:[\s\S]*Airflow/);
    await careers.evaluate(() => history.pushState({}, "", "/careers/analyst?tab=2")); // another job without a new page
    await expect.poll(fit).toBe("");
    await inPanel("document.getElementById('refresh').click()");
    await expect.poll(fit).toMatch(/Fit: \d+%/);
    expect(await jobs()).toBe(before); // nothing is saved by a check
    await careers.close();
    await page.bringToFront();
    await expect.poll(fit).toBe("");
  });

  await test.step("Save to board opens the share page with the title, link and selection", async () => {
    await page.evaluate(() => getSelection()!.selectAllChildren(document.getElementById("about")!));
    const opened = context.waitForEvent("page");
    await inPanel("document.getElementById('clip').click()");
    const share = await opened;
    await expect(share.getByLabel("Job title *")).toHaveValue("Product Lead");
    await expect(share.getByLabel("Company *")).toHaveValue("Acme Pay");
    await expect(share.getByLabel("Link")).toHaveValue(jobUrl);
    await expect(share.getByLabel("Description")).toHaveValue(/^Own the merchant onboarding roadmap\./);
    await share.close();
  });

  await test.step("Send job to Job Hunter, from the right-click menu, does the same", async () => {
    await page.bringToFront();
    const opened = context.waitForEvent("page");
    // The menu itself is drawn by the system, so its click is stood in for.
    await worker.evaluate(async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { chrome } = globalThis as any;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      chrome.contextMenus.onClicked.dispatch({ menuItemId: "send-job", pageUrl: tab.url }, tab);
    });
    const share = await opened;
    await expect(share.getByLabel("Job title *")).toHaveValue("Product Lead");
    await expect(share.getByLabel("Description")).toHaveValue(/^Own the merchant/);
    await share.close();
  });

  await test.step("on LinkedIn's desktop search, the job open beside the list is saved with its title and company", async () => {
    // A synthetic copy of the page, served in LinkedIn's place: its tab title names the search, not the job.
    const linkedin = "https://www.linkedin.com/jobs/search/?currentJobId=4123456789&keywords=product%20manager";
    await context.route(/^https:\/\/www\.linkedin\.com\//, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: readFileSync("fixtures/linkedin/desktop-search-panel.html", "utf8") }));
    const li = await context.newPage();
    await li.goto(linkedin);
    await clickIcon(linkedin);
    await expect.poll(panelText).toContain("Recommended jobs for you");
    const opened = context.waitForEvent("page");
    await inPanel("document.getElementById('clip').click()");
    const share = await opened;
    await expect(share.getByLabel("Job title *")).toHaveValue("Senior Product Manager – Search");
    await expect(share.getByLabel("Company *")).toHaveValue("Saffron Pay");
    await expect(share.getByLabel("Link")).toHaveValue(linkedin);
    await expect(share.getByLabel("Description")).toHaveValue(/Own the Search roadmap/);
    await share.close();
    await li.close();
    await context.unroute(/^https:\/\/www\.linkedin\.com\//);
  });

  await test.step("a page it was not clicked on stays unread, and the panel says what to do", async () => {
    const other = await context.newPage();
    await other.goto(otherUrl);
    await inPanel("document.getElementById('clip').click()");
    await expect.poll(panelText).toContain("click the Job Hunter icon in the toolbar");
    await other.close();
  });

  // The same page in a tab, where Playwright can use the keyboard, the mouse and the clipboard.
  const panel = await context.newPage();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await panel.setViewportSize({ width: 360, height: 800 });
  await panel.goto(`chrome-extension://${id}/sidepanel.html`);
  await test.step("copy, then mark as applied", async () => {
    await panel.getByRole("button", { name: /Product Lead/ }).click();
    await expect(panel.getByRole("button", { name: /Product Lead/ })).toHaveAttribute("aria-expanded", "true");
    await panel.getByRole("button", { name: "Copy Tailored cover note" }).click();
    await expect(panel.getByText("Copied!")).toBeVisible();
    expect(await panel.evaluate(() => navigator.clipboard.readText())).toBe("My approved note <b>for Acme</b>");
    expect(await panel.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const href = await panel.getByRole("link", { name: "Download Cover letter (Word)" }).getAttribute("href");
    expect((await context.request.get(href!)).headers()["content-type"]).toContain("wordprocessingml");

    await panel.getByRole("button", { name: "Mark as applied" }).click();
    await expect(panel.getByRole("status").filter({ hasText: "Product Lead, Acme Pay: marked as applied." })).toBeVisible();
    await expect(panel.getByRole("list", { name: "Applications" }).getByRole("listitem")).toHaveText([/^Data Analyst/]);
    const row = await client.from("applications").select("stage, applied_at").eq("job_id", here).single();
    expect(row.data).toMatchObject({ stage: "applied", applied_at: expect.any(String) });
  });
});
