/**
 * Sign-in provider marks, used unchanged as each provider's brand guidelines ask: Google's
 * four-colour "G" and LinkedIn's "in" bug. Decorative only; the button text names the provider.
 */
export function ProviderLogo({ provider }: { provider: string }) {
  if (provider === "google") {
    return (
      <svg aria-hidden="true" viewBox="0 0 48 48" width="18" height="18" className="shrink-0">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
      </svg>
    );
  }
  if (provider === "linkedin_oidc") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" className="shrink-0">
        <rect width="24" height="24" rx="3" fill="#0A66C2" />
        <path fill="#fff" d="M7.1 9.4H4.6V19h2.5V9.4zM5.85 5A1.45 1.45 0 1 0 5.85 7.9 1.45 1.45 0 0 0 5.85 5zM19.4 13.7c0-2.6-1.4-4.5-3.9-4.5-1.3 0-2.2.7-2.6 1.4V9.4h-2.4V19H13v-4.8c0-1.3.3-2.5 1.9-2.5s1.6 1.5 1.6 2.6V19h2.5z" />
      </svg>
    );
  }
  return null;
}
