"use client";

import { useEffect, useState } from "react";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/**
 * "Install Job Hunter" button. Shown only when the browser offers to install the app (Chrome on
 * Android fires `beforeinstallprompt`); after installing, a short confirmation.
 * Installing is what puts Job Hunter in other apps' Share menus.
 */
export function InstallApp({ className = "" }: { className?: string }) {
  const [offer, setOffer] = useState<InstallPrompt | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    // Opened as the installed app: the browser makes no offer, so nothing shows.
    const onOffer = (e: Event) => { e.preventDefault(); setOffer(e as InstallPrompt); };
    const onInstalled = () => { setOffer(null); setDone(true); };
    window.addEventListener("beforeinstallprompt", onOffer);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onOffer); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  if (done) return <p className={`notice notice-ok ${className}`}>Job Hunter is installed. It now appears when you tap Share in other apps.</p>;
  if (!offer) return null;
  return (
    <div className={`notice flex flex-wrap items-center gap-3 ${className}`}>
      <span className="mr-auto">Install Job Hunter to save jobs straight from LinkedIn, Naukri or any app with Share.</span>
      <button type="button" className="btn btn-primary" onClick={async () => {
        await offer.prompt();
        const { outcome } = await offer.userChoice;
        setOffer(null);
        if (outcome === "accepted") setDone(true);
      }}>Install app</button>
    </div>
  );
}
