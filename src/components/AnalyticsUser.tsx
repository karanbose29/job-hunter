"use client";
import { useEffect } from "react";
import { forgetUser, identifyUser, markAdmin } from "@/lib/analytics-client";

/**
 * Links PostHog visits to the signed-in account's id, as the privacy notice says, and unlinks after
 * sign-out. Admin accounts are left out entirely.
 */
export function AnalyticsUser({ userId, admin }: { userId: string | null; admin: boolean }) {
  useEffect(() => {
    markAdmin(admin);
    if (admin) return;
    if (userId) identifyUser(userId);
    else forgetUser();
  }, [userId, admin]);
  return null;
}
