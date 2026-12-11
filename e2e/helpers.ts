import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

export const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split("\n")
    .map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => [m[1], m[2]]),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) {
  throw new Error("Browser tests only run against local Supabase.");
}

/** A fresh, already-confirmed synthetic user on local Supabase. */
export async function newUser() {
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const email = `e2e-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  return { email, password };
}

export async function signIn(page: Page, user: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  // Let the landing page finish streaming; a test that ends mid-stream makes the server log
  // "The destination stream errored" (a client disconnect, not an app error).
  await page.waitForLoadState("load");
}
