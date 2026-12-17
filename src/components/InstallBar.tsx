"use client";

import Image from "next/image";
import posthog from "posthog-js";
import { useEffect, useRef } from "react";
import { askToInstall, closeInstallBar, useInstallBar } from "@/lib/install";

/**
 * Tells PostHog who the signed-in person is. The root layout already knows the Supabase user, so it passes
 * the stable user id (never the email) and this identifies once per sign-in; posthog-js remembers it from
 * there. When the layout renders signed out after an identified session, it resets so the next person
 * starts clean. Renders nothing. (Lives here because this is the client component the layout always renders.)
 */
export function PostHogIdentify({ userId, email, name }: { userId: string | null; email: string; name: string }) {
  useEffect(() => {
    // Not initialised when the PostHog key is missing.
    if (!posthog.__loaded) return;
    const identified = posthog.get_property("$user_state") === "identified";
    if (!userId) {
      if (identified) posthog.reset();
      return;
    }
    if (identified && posthog.get_distinct_id() === userId) return;
    // Switching directly between accounts: start a fresh identity before identifying the new one.
    if (identified) posthog.reset();
    posthog.identify(userId, { ...(email ? { email } : {}), ...(name ? { name } : {}) });
  }, [userId, email, name]);
  return null;
}

/**
 * On phones, a bar that stays at the bottom of the screen until the person installs Job Hunter or
 * closes it. It takes its own space after the footer, so it never covers the end of a page.
 * iPhones have no install button for websites, so there it opens the steps.
 */
export function InstallBar() {
  const kind = useInstallBar();
  const steps = useRef<HTMLDialogElement>(null);
  if (!kind) return null;
  const install = async () => {
    if (kind === "iphone") return steps.current?.showModal();
    if (!(await askToInstall())) closeInstallBar();
  };
  return (
    <section aria-label="Install Job Hunter" className="install-bar slide-up">
      <Image src="/app-icon/192.png" alt="" width={40} height={40} unoptimized className="rounded-[9px]" />
      <div className="min-w-0 leading-[1.35]">
        <p className="m-0 font-semibold">Install Job Hunter</p>
        <p className="install-why">{kind === "android" ? "Save jobs from LinkedIn and Naukri" : "Open matches from your home screen"}</p>
      </div>
      <button type="button" className="btn" onClick={install}>{kind === "android" ? "Install" : "Show how"}</button>
      <button type="button" className="install-close" aria-label="Close install message" onClick={closeInstallBar}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </button>
      {kind === "iphone" && (
        <dialog ref={steps} aria-labelledby="install-steps" className="install-steps">
          <h2 id="install-steps" className="m-0">Add Job Hunter to your home screen</h2>
          <ol className="list-decimal pl-5 my-3 space-y-1.5">
            <li>Tap your browser&apos;s <strong>Share</strong> button. If you cannot see it, tap the ••• menu first.</li>
            <li>Choose <strong>Add to Home Screen</strong>.</li>
            <li>Tap <strong>Add</strong>.</li>
          </ol>
          <form method="dialog"><button className="btn w-full justify-center">Close</button></form>
        </dialog>
      )}
    </section>
  );
}
