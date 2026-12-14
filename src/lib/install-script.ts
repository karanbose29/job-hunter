/** Fired on window when the offer to install, or whether the bar was closed, changes (install.ts). */
export const INSTALL_CHANGED = "jh-install";

/** Runs in <head>: keeps Chrome's offer to install, which can come before React starts. */
export const INSTALL_SCRIPT = `(function(w){var s=w.jhInstall={offer:null,installed:false};function t(){w.dispatchEvent(new Event("${INSTALL_CHANGED}"))}w.addEventListener("beforeinstallprompt",function(e){e.preventDefault();s.offer=e;t()});w.addEventListener("appinstalled",function(){s.offer=null;s.installed=true;t()})})(window)`;
