import "server-only";

/** Sign-in providers the app offers, in display order. Keys are Supabase provider ids. */
export const PROVIDERS = {
  google: "Google",
  linkedin_oidc: "LinkedIn",
} as const;

export type Provider = keyof typeof PROVIDERS;

export function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && Object.hasOwn(PROVIDERS, value);
}

/** Which of our providers are switched on, given Supabase's public /auth/v1/settings response. */
export function providersFromSettings(settings: unknown): Provider[] {
  const external = (settings as { external?: Record<string, unknown> } | null)?.external ?? {};
  return (Object.keys(PROVIDERS) as Provider[]).filter((p) => external[p] === true);
}

/**
 * Providers switched on in Supabase (Authentication → Sign In / Providers), so a button only
 * appears once its provider is set up. Cached for five minutes; on any failure, show none.
 */
export async function enabledProviders(): Promise<Provider[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  try {
    const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key }, next: { revalidate: 300 } });
    if (!res.ok) return [];
    return providersFromSettings(await res.json());
  } catch {
    return [];
  }
}
