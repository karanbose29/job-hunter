"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { signInWithGoogleToken } from "@/app/login/google";

type Gis = {
  accounts: {
    id: {
      initialize(o: Record<string, unknown>): void;
      renderButton(el: HTMLElement, o: Record<string, unknown>): void;
    };
  };
};
declare global {
  interface Window { google?: Gis }
}

/** A random nonce, and its SHA-256 in hex: Google puts the hash in the token, Supabase checks it against the nonce. */
async function makeNonce() {
  const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/[+/=]/g, (c) => (c === "+" ? "-" : c === "/" ? "_" : ""));
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return { raw, hashed: Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("") };
}

/**
 * Google's own "Continue with Google" button, run on job-hunter.tech, so Google's account chooser
 * names Job Hunter rather than the Supabase address. If Google's script cannot load (blocked, or
 * offline), `fallback` shows instead: the redirect sign-in through Supabase.
 */
export function GoogleButton({ clientId, next, fallback }: { clientId: string; next: string | null; fallback: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();

  const render = useCallback(async () => {
    const gis = window.google?.accounts.id;
    if (!gis || !box.current) return;
    const nonce = await makeNonce();
    gis.initialize({
      client_id: clientId,
      nonce: nonce.hashed,
      ux_mode: "popup",
      use_fedcm_for_button: true,
      context: "signin",
      callback: ({ credential }: { credential?: string }) => {
        setErr("");
        start(async () => {
          const r = await signInWithGoogleToken(credential, nonce.raw, next);
          if (r?.err) setErr(r.err);
        });
      },
    });
    const theme = document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    gis.renderButton(box.current, {
      type: "standard", size: "large", text: "continue_with", shape: "rectangular", logo_alignment: "center",
      theme: theme === "dark" ? "filled_black" : "outline",
      width: Math.min(400, Math.max(200, Math.round(box.current.getBoundingClientRect().width))),
    });
    setState("ready");
  }, [clientId, next]);

  // Coming back to the page: the script is already there, so onReady may not fire again.
  useEffect(() => { if (window.google) void render(); }, [render]);

  if (state === "failed") return <>{fallback}</>;
  return (
    <div className="space-y-2">
      <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" onReady={() => void render()} onError={() => setState("failed")} />
      <div ref={box} className="flex min-h-11 w-full justify-center" aria-busy={state === "loading" || pending} />
      {pending && <p className="hint text-center" role="status">Signing you in…</p>}
      {err && <p className="notice notice-warn" role="alert">{err}</p>}
    </div>
  );
}
