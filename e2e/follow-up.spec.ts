import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { addDays, shortDate, todayInIndia } from "../src/lib/dates";
import { env, newUser, signIn } from "./helpers";

const india = (days = 0) => {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return new Date(Date.parse(`${d}T12:00:00Z`) + days * 864e5);
};
const short = (days: number) => india(days).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
/** As the job page writes a date: with its year when that is not this year (late December). */
const onJobPage = (days: number) => shortDate(addDays(todayInIndia(), days));

async function setUp(titles: string[]) {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  for (const t of titles) {
    expect((await client.rpc("add_job", { p_title: t, p_company: "Kite Labs", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() })).error).toBeNull();
  }
  return u;
}
const col = (page: Page, name: string) => page.getByRole("region", { name: new RegExp(`^${name}`) });

test("candidates drag a card into Follow up, pick its date, and see every date they had", async ({ page }) => {
  const u = await setUp(["Head of Growth"]);
  await signIn(page, u);
  await page.goto("/track");
  const card = () => page.getByRole("article", { name: "Head of Growth" });
  await expect(col(page, "Follow up")).toContainText("To move one here now, drag it, or choose Follow up in its menu.");

  // Drag from Saved into Follow up: it is applied, and due today. Undo puts it back.
  await card().dragTo(col(page, "Follow up"));
  await expect(col(page, "Follow up")).toContainText("Head of Growth");
  await expect(page.getByRole("status").filter({ hasText: "in Follow up, due today" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(col(page, "Saved")).toContainText("Head of Growth");

  await expect(page.getByRole("status").filter({ hasText: "Move undone." })).toBeVisible();
  await page.waitForLoadState("networkidle"); // the board has refreshed from the server
  await card().dragTo(col(page, "Follow up"));
  await expect(page.getByRole("status").filter({ hasText: "in Follow up, due today" })).toBeVisible();
  await page.reload();
  await expect(col(page, "Follow up").getByTestId("follow-up-date")).toHaveText("Follow-up due today");

  // Pick another day: the card waits in Applied until then.
  await card().getByRole("button", { name: "Change date for following up on Head of Growth" }).click();
  const dialog = page.getByRole("dialog", { name: "When will you follow up?" });
  await dialog.getByLabel(/^In 3 days/).check();
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(col(page, "Applied")).toContainText("Head of Growth");
  await expect(col(page, "Applied").getByTestId("follow-up-date")).toHaveText(`Follow up by ${short(3)} (your date)`);

  // Back into Follow up with the ⋯ menu, which asks for the date.
  await page.getByRole("button", { name: "Move Head of Growth, Kite Labs" }).click();
  await page.getByRole("menuitem", { name: "Follow up…" }).click();
  await expect(dialog.getByLabel(/^Today/)).not.toBeChecked();
  await dialog.getByLabel(/^Today/).check();
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(col(page, "Follow up")).toContainText("Head of Growth");

  // Dragging it back to Applied means "not yet": the date moves 7 days out.
  await page.waitForLoadState("networkidle");
  await card().dragTo(col(page, "Applied"));
  await expect(page.getByRole("status").filter({ hasText: `follow up on ${short(7)}` })).toBeVisible();
  await page.reload();
  await expect(col(page, "Applied").getByTestId("follow-up-date")).toHaveText(`Follow up by ${short(7)} (your date)`);
  await expect(card().getByTestId("earlier-follow-ups")).toContainText(`${short(0)}, changed`);
  await expect(card().getByTestId("earlier-follow-ups")).toContainText(`${short(3)}, changed`);
  await expect(card().getByTestId("earlier-follow-ups")).toContainText("and 1 more");
  // The current date comes first, the earlier ones under it.
  const lines = await card().locator("p").evaluateAll((ps) => ps.map((p) => p.getAttribute("data-testid")));
  expect(lines.indexOf("follow-up-date")).toBeLessThan(lines.indexOf("earlier-follow-ups"));

  // The job page lists them all, and changes the date without script.
  await card().getByRole("link", { name: "Head of Growth", exact: true }).click();
  await page.getByRole("link", { name: "Activity" }).click();
  const all = page.getByRole("list", { name: "All follow-up dates" });
  await expect(all.getByRole("listitem")).toHaveCount(5);
  await expect(all.getByRole("listitem").first()).toContainText(`${onJobPage(7)}Upcoming, your date`);
  await page.getByRole("button", { name: /^Tomorrow/ }).click();
  await expect(page.getByText("Follow-up date saved.")).toBeVisible();
  await expect(all.getByRole("listitem")).toHaveCount(6);
  await expect(page.getByText(`Next: ${onJobPage(1)} (your date)`)).toBeVisible();
});

test("on a phone, the ⋯ menu moves a card into Follow up with a quick date", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const u = await setUp(["Ops Lead"]);
  await signIn(page, u);
  await page.goto("/track");
  await page.getByRole("button", { name: "Move Ops Lead, Kite Labs" }).click();
  await page.getByRole("menuitem", { name: "Follow up…" }).click();
  const dialog = page.getByRole("dialog", { name: "When will you follow up?" });
  await expect(dialog).toContainText("This also moves it to Applied.");
  // A date before today cannot be saved.
  await dialog.getByLabel("Another date").check();
  await dialog.getByLabel("Date", { exact: true }).fill(india(-1).toISOString().slice(0, 10));
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Pick today or a later date.");
  await dialog.getByLabel(/^Today/).check();
  await dialog.getByRole("button", { name: "Save date" }).click();
  // The message uses the screen's width and stays clear of the Ask Job Hunter button.
  const toast = page.getByRole("status").filter({ hasText: "Ops Lead" });
  const box = (await toast.boundingBox())!;
  expect(box.width).toBeGreaterThan(330);
  const ask = (await page.getByRole("button", { name: /Ask Job Hunter/ }).boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(ask.y);
  // The phone shows the stage the card went to.
  await expect(page.getByLabel("Stage", { exact: true })).toHaveValue("followup");
  await expect(col(page, "Follow up")).toBeVisible();
  await expect(col(page, "Follow up")).toContainText("Ops Lead");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
