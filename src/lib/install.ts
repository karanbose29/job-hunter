/**
 * Installing Job Hunter on a phone. Chrome on Android makes an offer (`beforeinstallprompt`) once per
 * page load, often before React starts, so a small script in <head> keeps it. Keeping it also stops
 * Chrome's own message, which goes away by itself; ours stays until the person installs or closes it.
 * Closing is remembered in this browser's local storage only, for 14 days.
 */
import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { INSTALL_CHANGED } from "./install-script";

export type InstallOffer = Event & { prompt: () => Promise<unknown>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
declare global {
  interface Window { jhInstall?: { offer: InstallOffer | null; installed: boolean; closed?: boolean } }
}

const KEY = "jh-install-closed";
export const QUIET_DAYS = 14;

/** Whether the bar was closed within the last 14 days. A date in the future (a changed clock) does not count. */
export function closedRecently(saved: string | null, now: number): boolean {
  const at = Number(saved);
  return at > 0 && at <= now && now - at < QUIET_DAYS * 86_400_000;
}

/** iPhone browsers that can add to the Home Screen. The browsers inside other apps cannot. */
export function iphoneCanAdd(userAgent: string): boolean {
  return /iPhone/.test(userAgent) && /Safari\//.test(userAgent) && !/FBAN|FBAV|Instagram|LinkedInApp|Twitter|Snapchat|Line\/|GSA\/|MicroMessenger/.test(userAgent);
}

const PHONE = "(pointer: coarse) and (max-width: 767px)";

function subscribe(onChange: () => void) {
  const phone = matchMedia(PHONE);
  phone.addEventListener("change", onChange);
  window.addEventListener(INSTALL_CHANGED, onChange);
  return () => { phone.removeEventListener("change", onChange); window.removeEventListener(INSTALL_CHANGED, onChange); };
}

function phoneOffer(): "android" | "iphone" | null {
  if (!matchMedia(PHONE).matches || matchMedia("(display-mode: standalone)").matches || window.jhInstall?.closed) return null;
  try {
    if (closedRecently(localStorage.getItem(KEY), Date.now())) return null;
  } catch {
    // Storage is blocked: closing lasts until the page is reloaded.
  }
  return window.jhInstall?.offer ? "android" : iphoneCanAdd(navigator.userAgent) ? "iphone" : null;
}

/** Which install bar to show on this page, if any. The share page has its own steps and button. */
export function useInstallBar(): "android" | "iphone" | null {
  const kind = useSyncExternalStore(subscribe, phoneOffer, () => null);
  return usePathname() === "/share" ? null : kind;
}

export const useInstallOffer = () => useSyncExternalStore(subscribe, () => window.jhInstall?.offer ?? null, () => null);
export const useInstalled = () => useSyncExternalStore(subscribe, () => window.jhInstall?.installed ?? false, () => false);

export function closeInstallBar() {
  if (window.jhInstall) window.jhInstall.closed = true;
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {
    // See phoneOffer.
  }
  window.dispatchEvent(new Event(INSTALL_CHANGED));
}

/** Opens the browser's own install question. An offer can be used once, whatever the answer. */
export async function askToInstall(): Promise<boolean> {
  const offer = window.jhInstall?.offer;
  if (!offer) return false;
  await offer.prompt();
  const { outcome } = await offer.userChoice;
  if (window.jhInstall) window.jhInstall.offer = null;
  window.dispatchEvent(new Event(INSTALL_CHANGED));
  return outcome === "accepted";
}
