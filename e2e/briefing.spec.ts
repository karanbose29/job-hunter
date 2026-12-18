import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

/** A candidate with one application 9 days into Applied and one Ready card left 4 days. */
async function seeded() {
  const user = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  await client.auth.signInWithPassword(user);
  const add = async (title: string, company: string, stage: string, days: number) => {
    const r = await client.rpc("add_job", { p_title: title, p_company: company, p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
    expect(r.error).toBeNull();
    const id = r.data.application.id as string;
    expect((await client.rpc("move_application", { p_application_id: id, p_stage: stage, p_outcome: null, p_note: null })).error).toBeNull();
    expect((await admin.from("applications").update({ stage_changed_at: new Date(Date.now() - days * 864e5).toISOString() }).eq("id", id)).error).toBeNull();
  };
  await add("Senior Product Manager", "Swiggy", "applied", 9);
  await add("Growth Lead", "Zerodha", "preparing", 4);
  return user;
}

test("the dashboard briefing filters, snoozes and takes a snooze back", async ({ page }) => {
  await signIn(page, await seeded());
  await page.goto("/dashboard");
  const list = page.getByRole("region", { name: "Needs your attention" });
  await expect(page.getByRole("list", { name: "Summary" }).getByRole("link", { name: /Follow-ups due/ })).toContainText("1");
  await expect(list.getByText("Find someone to follow up with", { exact: true })).toBeVisible();
  await expect(list.getByText("Prepare it, or close it", { exact: true })).toBeVisible();

  // Waiting for a reply leaves out the Ready card.
  await list.getByRole("link", { name: /Waiting for a reply/ }).click();
  await expect(page).toHaveURL(/show=waiting/);
  await expect(list.getByText("Prepare it, or close it", { exact: true })).toHaveCount(0);

  // Snooze it, then take it back.
  await list.getByText("Snooze or dismiss").first().click();
  await list.getByRole("button", { name: "3 days" }).click();
  await expect(list.getByRole("status")).toContainText("Snoozed for 3 days.");
  await expect(list.getByText("Find someone to follow up with", { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/show=waiting/);
  await list.getByRole("button", { name: "Undo" }).click();
  await expect(list.getByRole("status")).toContainText("Back on your list.");
  await expect(list.getByText("Find someone to follow up with", { exact: true })).toBeVisible();

  // Dismiss with a reason.
  await list.getByText("Snooze or dismiss").first().click();
  await list.getByText("Recruiter asked me to wait").click();
  await list.getByRole("button", { name: "Dismiss" }).click();
  await expect(list.getByRole("status")).toContainText("Dismissed.");
});

test("Hunt shows how many things are due, linking to the dashboard", async ({ page }) => {
  await signIn(page, await seeded());
  await page.goto("/hunt");
  const pill = page.getByRole("link", { name: /2 things need you today/ });
  await expect(pill).toContainText("Find someone to follow up with");
  await pill.click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("a follow-up row shows its draft in place, with the gaps to fill and the linked person", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const user = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const { data: auth } = await client.auth.signInWithPassword(user);
  const r = await client.rpc("add_job", { p_title: "Brand Manager", p_company: "Nykaa", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
  expect(r.error).toBeNull();
  const appId = r.data.application.id as string;
  expect((await client.rpc("move_application", { p_application_id: appId, p_stage: "applied", p_outcome: null, p_note: null })).error).toBeNull();
  expect((await admin.from("applications").update({ stage_changed_at: new Date(Date.now() - 9 * 864e5).toISOString() }).eq("id", appId)).error).toBeNull();
  const contact = await client.from("contacts").insert({ user_id: auth.user!.id, name: "Priya Shah", email: "priya@example.test" }).select("id").single();
  expect(contact.error).toBeNull();
  expect((await client.from("application_contacts").insert({ user_id: auth.user!.id, application_id: appId, contact_id: contact.data!.id, role: "recruiter" })).error).toBeNull();

  await signIn(page, user);
  await page.goto("/dashboard");
  const list = page.getByRole("region", { name: "Needs your attention" });
  const row = list.getByRole("listitem").filter({ hasText: "Follow up on your application" });
  await row.getByText("Show draft").click();
  await expect(row).toContainText("Started from your profile. Not edited yet.");
  await expect(row).toContainText("Following up: Brand Manager application");
  await expect(row.getByRole("paragraph").filter({ hasText: "Fill in before sending" })).toContainText("[name]");
  await expect(row.getByRole("link", { name: "Email Priya Shah" })).toHaveAttribute("href", /^mailto:priya@example\.test\?subject=/);
  await row.getByRole("button", { name: "Copy" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Following up: Brand Manager application");
  await expect(row.getByRole("link", { name: "Edit on the job page" })).toHaveAttribute("href", /\?tab=prepare&draft=follow_up#message-follow_up$/);

  await row.getByRole("button", { name: /I've followed up/ }).click();
  await expect(list.getByRole("status")).toContainText("Follow-up recorded.");

  // The job page opens with that draft open.
  await page.goto(`/jobs/${r.data.job.id}?tab=prepare&draft=follow_up#message-follow_up`);
  await expect(page.locator("#message-follow_up")).toHaveAttribute("open", "");
  await expect(page.locator("#message-thank_you")).not.toHaveAttribute("open");
});

test("the Draft a follow-up shortcut opens that row with its draft showing", async ({ page }) => {
  const user = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const { data: auth } = await client.auth.signInWithPassword(user);

  const add = async (title: string, company: string, stage: string, days: number) => {
    const r = await client.rpc("add_job", { p_title: title, p_company: company, p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
    expect(r.error).toBeNull();
    const appId = r.data.application.id as string;
    expect((await client.rpc("move_application", { p_application_id: appId, p_stage: stage, p_outcome: null, p_note: null })).error).toBeNull();
    expect((await admin.from("applications").update({ stage_changed_at: new Date(Date.now() - days * 864e5).toISOString() }).eq("id", appId)).error).toBeNull();
    return appId;
  };
  // An interview tomorrow comes first, so the follow-up is a later row and gets a chip.
  const iv = await add("Strategy Manager", "Razorpay", "interviewing", 3);
  expect((await client.rpc("set_interview_at", { p_application_id: iv, p_at: new Date(Date.now() + 20 * 3600e3).toISOString() })).error).toBeNull();
  const fu = await add("Brand Manager", "Nykaa", "applied", 9);
  const contact = await client.from("contacts").insert({ user_id: auth.user!.id, name: "Priya Shah", email: "priya@example.test" }).select("id").single();
  expect((await client.from("application_contacts").insert({ user_id: auth.user!.id, application_id: fu, contact_id: contact.data!.id, role: "recruiter" })).error).toBeNull();

  await signIn(page, user);
  await page.goto("/dashboard");
  const chips = page.getByRole("navigation", { name: "Shortcuts" }).getByRole("link");
  await expect(chips).toHaveText([/^Draft a follow-up/, /^Add a job/]);
  await chips.first().click();
  await expect(page).toHaveURL(/open=follow_up-/);
  const row = page.getByRole("listitem").filter({ hasText: "Follow up on your application" });
  await expect(row).toContainText("Following up: Brand Manager application");
  await expect(row.getByRole("link", { name: "Email Priya Shah" })).toBeVisible();
});

test("a saved job where the candidate knows someone suggests asking them, with the message in the row", async ({ page }) => {
  const user = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { data: auth } = await client.auth.signInWithPassword(user);
  const r = await client.rpc("add_job", { p_title: "Senior PM", p_company: "Swiggy", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
  expect(r.error).toBeNull();
  expect((await client.from("contacts").insert({ user_id: auth.user!.id, name: "Priya Shah", company: "Swiggy", relationship_strength: 3, how_we_know: "Worked together at Lumen", profile_url: "https://www.linkedin.com/in/priya-example" })).error).toBeNull();

  await signIn(page, user);
  await page.goto("/dashboard");
  const row = page.getByRole("listitem").filter({ hasText: "Ask Priya Shah about this role" });
  await expect(row).toContainText("Senior PM, Swiggy");
  await row.getByText("Show draft").click();
  await expect(row).toContainText("We worked together at Lumen. I'm interested in the Senior PM role at Swiggy.");
  await expect(row.getByRole("link", { name: "Open their profile" })).toBeVisible();
  await row.getByText("Email", { exact: true }).click();
  await expect(row.getByRole("link", { name: "Open in my email app" })).toBeVisible();

  await row.getByRole("button", { name: /I've sent it/ }).click();
  const note = page.locator(".notice[role=status]");
  await expect(note).toContainText("Marked as asked.");
  await expect(page.getByText("Ask Priya Shah about this role")).toHaveCount(0);
  await note.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".notice[role=status]")).toContainText("Put back as it was.");
  await expect(page.getByText("Ask Priya Shah about this role", { exact: true })).toBeVisible();
});
