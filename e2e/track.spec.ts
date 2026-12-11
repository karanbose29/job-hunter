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
  await expect(page.getByRole("menuitem", { name: "Tailoring" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Applied" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(col("Tailoring")).toContainText("Head of Strategy");
  await expect(page.getByRole("status").filter({ hasText: "Moved to Tailoring" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(col("Saved")).toContainText("Head of Strategy");
  await expect(page.getByRole("button", { name: "Move Head of Strategy, Kite Labs" })).toBeFocused();

  // Follow up: the card returns to Applied.
  await col("Follow up").getByRole("button", { name: "Mark followed up" }).click();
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
  await expect(page.getByRole("status").filter({ hasText: "It is in Archive" })).toBeVisible();

  // The archive shows the outcome and can reopen it.
  await page.getByRole("link", { name: "Archive" }).click();
  const row = page.getByRole("row").filter({ hasText: "Head of Strategy" });
  await expect(row).toContainText("Rejected");
  await expect(row).toContainText("Went with an internal candidate");
  await row.getByRole("button", { name: "Reopen Head of Strategy, Kite Labs" }).click();
  await expect(page.getByText("Application reopened.")).toBeVisible();
  await page.getByRole("link", { name: "Board" }).click();
  await expect(col("Saved")).toContainText("Head of Strategy");

  // List view shows every active card.
  await page.getByRole("link", { name: "List" }).click();
  await expect(page.getByRole("table")).toContainText("Head of Strategy");
  await expect(page.getByRole("table")).toContainText("Chief of Staff");
});

test("on a phone the board shows one stage at a time, picked from the stage strip", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  expect((await client.rpc("add_job", { p_title: "Board Advisor", p_company: "Gull", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() })).error).toBeNull();
  await signIn(page, u);
  await page.goto("/track");
  await expect(page.getByRole("region", { name: /^Saved/ })).toBeVisible();
  await expect(page.getByRole("region", { name: /^Offer/ })).toBeHidden();
  await page.getByRole("group", { name: "Stages" }).getByRole("button", { name: /^Offer/ }).click();
  await expect(page.getByRole("region", { name: /^Offer/ })).toBeVisible();
  await expect(page.getByRole("region", { name: /^Saved/ })).toBeHidden();
  // No sideways scrolling on the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
