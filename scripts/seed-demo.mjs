// Creates the synthetic reviewer account on LOCAL Supabase only.
// Usage: node scripts/seed-demo.mjs   (reads .env.local)
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")
    .map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) {
  console.error("Refusing to run: this script only seeds local Supabase.");
  process.exit(1);
}
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const { error } = await admin.auth.admin.createUser({
  email: env.DEMO_REVIEWER_EMAIL, password: env.DEMO_REVIEWER_PASSWORD, email_confirm: true,
});
if (error && !/already/i.test(error.message)) {
  console.error(error.message);
  process.exit(1);
}
console.log(`Reviewer account ready: ${env.DEMO_REVIEWER_EMAIL} (password in .env.local)`);
