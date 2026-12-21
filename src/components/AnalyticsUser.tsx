"use client";
import { useEffect } from "react";
import { forgetUser, identifyUser, markAdmin } from "@/lib/analytics-client";

/**
 * Links PostHog visits to the signed-in account's id, as the privacy notice says, and unlinks after
 * sign-out. Admin accounts are left out entirely; test accounts are tagged test_account.
 */
export function AnalyticsUser({ userId, admin, test = false }: { userId: string | null; admin: boolean; test?: boolean }) {
  useEffect(() => {
    markAdmin(admin);
    if (admin) return;
    if (userId) identifyUser(userId, test);
    else forgetUser();
  }, [userId, admin, test]);
  return null;
}
