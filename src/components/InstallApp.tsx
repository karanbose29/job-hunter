"use client";

import { askToInstall, useInstallBar, useInstalled, useInstallOffer } from "@/lib/install";

/**
 * "Install Job Hunter" button within a page. Shown only when the browser offers to install the app
 * and the bar at the bottom of the phone's screen (InstallBar) is not already showing; after
 * installing, a short confirmation. Installing is what puts Job Hunter in other apps' Share menus.
 */
export function InstallApp({ className = "" }: { className?: string }) {
  const offer = useInstallOffer();
  const installed = useInstalled();
  const bar = useInstallBar();

  if (installed) return <p className={`notice notice-ok ${className}`}>Job Hunter is installed. It now appears when you tap Share in other apps.</p>;
  if (!offer || bar) return null;
  return (
    <div className={`notice flex flex-wrap items-center gap-3 ${className}`}>
      <span className="mr-auto">Install Job Hunter to save jobs straight from LinkedIn, Naukri or any app with Share.</span>
      <button type="button" className="btn" onClick={askToInstall}>Install app</button>
    </div>
  );
}
