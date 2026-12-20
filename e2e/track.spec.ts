import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { env, newUser, signIn } from "./helpers";

test("the Track board moves, undoes, closes, follows up and reopens cards", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const add = async (title: string) => {
    const r = await client.rpc("add_job", { p_title: title, p_company: "Kite Labs", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
    expect(r.error).toBeNull();
    return (await client.from("applications").select("id").order("created_at", { ascending: false }).limit(1).single()).data!.id as string;
  };
  await add("Head of Strategy");
  const chase = await add("Chief of Staff");
  expect((await client.rpc("move_application", { p_application_id: chase, p_stage: "applied", p_outcome: null, p_note: null })).error).toBeNull();
  expect((await client.rpc("answer_confirmation", { p_application_id: chase, p_answer: "submitted" })).error).toBeNull();
  // Applied 9 days ago, so it is due a follow-up.
  expect((await admin.from("applications").update({ stage_changed_at: new Date(Date.now() - 9 * 864e5).toISOString() }).eq("id", chase)).error).toBeNull();

  await signIn(page, u);
  await page.goto("/track");
  const col = (name: string) => page.getByRole("region", { name: new RegExp(`^${name}`) });
  await expect(col("Saved")).toContainText("Head of Strategy");
  await expect(col("Follow up")).toContainText("Chief of Staff");
  await expect(col("Follow up")).toContainText("Applied 9 days ago");

  // Move with the keyboard menu, then undo.
  await page.getByRole("button", { name: "Move Head of Strategy, Kite Labs" }).click();
  await expect(page.getByRole("menuitem", { name: "Ready" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Applied" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(col("Ready")).toContainText("Head of Strategy");
  await expect(page.getByRole("status").filter({ hasText: "Moved to Ready" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(col("Saved")).toContainText("Head of Strategy");
  await expect(page.getByRole("button", { name: "Move Head of Strategy, Kite Labs" })).toBeFocused();

  // Follow up: the card returns to Applied.
  await col("Follow up").getByRole("button", { name: "Followed up with Kite Labs, Chief of Staff" }).click();
  await expect(col("Applied")).toContainText("Chief of Staff");
  await expect(page.getByRole("status").filter({ hasText: "follow-up recorded" })).toBeVisible();
  await page.reload();
  await expect(col("Applied")).toContainText("Chief of Staff");
  await expect(col("Follow up")).toContainText("Nothing to chase yet.");

  // Close needs an outcome.
  await page.getByRole("button", { name: "Move Head of Strategy, Kite Labs" }).click();
  await page.getByRole("menuitem", { name: "Close…" }).click();
  const dialog = page.getByRole("dialog", { name: "Close this application" });
  await dialog.getByRole("button", { name: "Close application" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Rejected").check();
  await dialog.getByLabel("Note (optional)").fill("Went with an internal candidate");
  await dialog.getByRole("button", { name: "Close application" }).click();
  await expect(col("Saved")).not.toContainText("Head of Strategy");
  await expect(page.getByRole("status").filter({ hasText: "Find it in Closed jobs" })).toBeVisible();

  // Ghosted permanently is a fourth outcome, told apart from the Ghosted column.
  await page.getByRole("button", { name: "Move Chief of Staff, Kite Labs" }).click();
  await page.getByRole("menuitem", { name: "Close…" }).click();
  const ghosted = dialog.getByRole("radio", { name: "Ghosted permanently" });
  await expect(ghosted).toHaveAccessibleDescription(/Move the card to Ghosted instead/);
  await ghosted.check();
  await dialog.getByRole("button", { name: "Close application" }).click();
  await expect(col("Applied")).not.toContainText("Chief of Staff");

  // Closed jobs, in the account menu, shows the outcome and can reopen it. Its old address leads there too.
  await page.goto("/track?view=archive");
  await expect(page).toHaveURL(/\/track\/closed$/);
  await page.goto("/track");
  await page.getByRole("button", { name: "Your profile and account" }).click();
  await page.getByRole("menuitem", { name: "Closed jobs" }).click();
  const row = page.getByRole("row").filter({ hasText: "Head of Strategy" });
  await expect(row).toContainText("Rejected");
  await expect(row).toContainText("Went with an internal candidate");
  await expect(page.getByRole("row").filter({ hasText: "Chief of Staff" })).toContainText("Ghosted permanently");
  await row.getByRole("button", { name: "Reopen Head of Strategy, Kite Labs" }).click();
  await expect(page.getByText("Application reopened.")).toBeVisible();
  await page.getByRole("link", { name: "← Track" }).click();
  await expect(col("Saved")).toContainText("Head of Strategy");
});

test("on a phone the board shows one stage at a time, picked from the stage list", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  expect((await client.rpc("add_job", { p_title: "Board Advisor", p_company: "Gull", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() })).error).toBeNull();
  await signIn(page, u);
  await page.goto("/track");
  await expect(page.getByRole("region", { name: /^Saved/ })).toBeVisible();
  await expect(page.getByRole("region", { name: /^Offer/ })).toBeHidden();
  await page.getByLabel("Stage", { exact: true }).selectOption("offer");
  await expect(page.getByRole("region", { name: /^Offer/ })).toBeVisible();
  await expect(page.getByRole("region", { name: /^Saved/ })).toBeHidden();
  // No sideways scrolling on the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Tapping the card, not just its title, opens the job; its ⋯ menu still only opens the menu.
  await page.getByLabel("Stage", { exact: true }).selectOption("saved");
  const card = page.getByRole("article", { name: "Board Advisor" });
  await card.getByRole("button", { name: /^Move Board Advisor/ }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page).toHaveURL(/\/track/);
  // The close dialog fits the phone and offers all four outcomes.
  await page.getByRole("menuitem", { name: "Close…" }).click();
  const dialog = page.getByRole("dialog", { name: "Close this application" });
  for (const o of ["Offer accepted", "Rejected", "I withdrew", "Ghosted permanently"]) await expect(dialog.getByRole("radio", { name: o })).toBeVisible();
  await dialog.getByRole("radio", { name: "Ghosted permanently" }).scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await card.getByRole("button", { name: /^Move Board Advisor/ }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await card.getByText("Gull").click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}/);
});

test("the Undo message stays open while pointed at or focused, then closes 7 seconds later", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  expect((await client.rpc("add_job", { p_title: "Timing Role", p_company: "Wren", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() })).error).toBeNull();
  await page.clock.install();
  await signIn(page, u);
  await page.goto("/track");
  const toast = page.locator(".toast");
  const moveToReady = async () => {
    await page.getByRole("button", { name: "Move Timing Role, Wren" }).click();
    await page.getByRole("menuitem", { name: "Ready" }).click();
    await expect(toast).toContainText("Moved to Ready");
  };

  // Pointer over it: it stays; once the pointer leaves, it closes after 7 seconds.
  await moveToReady();
  await toast.hover();
  await page.clock.runFor(20_000);
  await expect(toast).toBeVisible();
  await page.mouse.move(5, 5);
  await page.clock.runFor(6_000);
  await expect(toast).toBeVisible();
  await page.clock.runFor(2_000);
  await expect(toast).toHaveCount(0);

  // Keyboard focus on Undo: it stays, and Undo still works.
  await page.getByRole("button", { name: "Move Timing Role, Wren" }).click();
  await page.getByRole("menuitem", { name: "Saved" }).click();
  await expect(toast).toContainText("Moved to Saved");
  await page.mouse.move(5, 5);
  await toast.getByRole("button", { name: "Undo" }).focus();
  await page.clock.runFor(20_000);
  await expect(toast).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: /^Ready/ })).toContainText("Timing Role");
});

test("the whole board fits the screen: no page scrolling, a long column scrolls inside itself", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  for (let i = 1; i <= 12; i++) {
    expect((await client.rpc("add_job", { p_title: `Senior Programme Manager ${i}`, p_company: "Kite Labs", p_location: "Bengaluru", p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() })).error).toBeNull();
  }
  await signIn(page, u);
  await page.goto("/track");
  const stages = ["Saved", "Ready", "Applied", "Follow up", "Interviewing", "Offer", "Ghosted"];
  const col = (name: string) => page.getByRole("region", { name: new RegExp(`^${name}`) });

  for (const [width, height, rows] of [[1920, 1080, 1], [1440, 900, 1], [1280, 720, 1], [1100, 700, 1], [1024, 768, 2], [768, 1024, 2]] as const) {
    await test.step(`${width} by ${height}`, async () => {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => {
        const d = document.documentElement;
        return { down: d.scrollHeight - window.innerHeight, across: d.scrollWidth - window.innerWidth };
      })).toEqual({ down: 0, across: 0 });
      const tops = new Set<number>();
      for (const name of stages) {
        await expect(col(name)).toBeInViewport({ ratio: 0.999 });
        tops.add(Math.round((await col(name).boundingBox())!.y));
      }
      expect(tops.size).toBe(rows);
      // Nothing inside a card is cut off sideways.
      expect(await page.evaluate(() => [...document.querySelectorAll(".board-cards, .board-card")].filter((e) => e.scrollWidth > e.clientWidth).length)).toBe(0);
    });
  }

  await test.step("the last card and its menu can be reached", async () => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const cards = col("Saved").getByRole("article");
    await expect(cards).toHaveCount(12);
    await cards.last().scrollIntoViewIfNeeded();
    await cards.last().getByRole("button", { name: /^Move / }).click();
    for (const name of ["Ready", "Close…"]) await expect(page.getByRole("menuitem", { name })).toBeInViewport({ ratio: 1 });
    await page.getByRole("menuitem", { name: "Ready" }).click();
    await expect(col("Ready").getByRole("article")).toHaveCount(1);
  });

  // One main action on the screen.
  await expect(page.locator(".btn-primary:visible")).toHaveText(["Add a job"]);
});
