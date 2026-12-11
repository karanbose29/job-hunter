import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { env, newUser, signIn } from "./helpers";

test("a hand-moved or snoozed application can be confirmed without moving stages or reopening the site", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  const add = async (title: string) => {
    const r = await client.rpc("add_job", { p_title: title, p_company: "Acme", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
    expect(r.error).toBeNull();
    return (await client.from("applications").select("id").order("created_at", { ascending: false }).limit(1).single()).data!.id as string;
  };
  const manual = await add("Manual role");
  expect((await client.rpc("move_stage", { p_application_id: manual, p_stage: "applied", p_reason: null })).error).toBeNull();
  const opened = await add("Opened role");
  expect((await client.rpc("record_external_open", { p_application_id: opened, p_url: "https://example.com/job" })).error).toBeNull();

  await signIn(page, u);
  await page.goto("/track");
  const banner = page.getByRole("region", { name: "Applications to confirm" });
  await expect(banner).toContainText("Opened role");
  await banner.getByRole("button", { name: "Still working" }).click();
  await expect(page.getByText(/We will ask again in a few days/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Applications to confirm" })).toHaveCount(0);

  // Both cards keep a direct control.
  const cardFor = (title: string) => page.locator("article").filter({ hasText: title });
  await cardFor("Manual role").getByRole("button", { name: "Confirm I submitted" }).click();
  await expect(cardFor("Manual role")).toContainText("Submission confirmed by you");
  await cardFor("Opened role").getByRole("button", { name: "Confirm I submitted" }).click();
  await expect(cardFor("Opened role")).toContainText("Submission confirmed by you");
  await expect(page.getByRole("button", { name: "Confirm I submitted" })).toHaveCount(0);
});
