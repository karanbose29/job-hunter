import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Uptime check for a monitor: is the app up, and can it reach Supabase auth and the database?
 * Returns no user data and no configuration. 200 when healthy, 503 otherwise.
 */
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const headers = { apikey: key ?? "", authorization: `Bearer ${key ?? ""}` };
  const probe = async (path: string, accept: (res: Response) => Promise<boolean>) => {
    if (!url || !key) return false;
    try {
      const res = await fetch(`${url}${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(5000) });
      return await accept(res);
    } catch {
      return false;
    }
  };
  // The database check asks for a table as an anonymous visitor. Anonymous access is revoked, so
  // Postgres itself answers "permission denied" (42501): that answer proves the database is up.
  // When the database is unreachable the API answers 503 instead.
  const [auth, database] = await Promise.all([
    probe("/auth/v1/health", async (res) => res.ok),
    probe("/rest/v1/accounts?select=user_id&limit=1", async (res) => {
      if (res.ok) return true;
      const body = (await res.json().catch(() => null)) as { code?: string } | null;
      return body?.code === "42501";
    }),
  ]);
  const ok = auth && database;
  return NextResponse.json(
    { ok, checks: { auth, database }, version: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7) },
    { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
