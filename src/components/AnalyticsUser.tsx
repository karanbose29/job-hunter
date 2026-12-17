"use client";
import { useEffect } from "react";
import { forgetUser, identifyUser } from "@/lib/analytics-client";

/** Links PostHog visits to the signed-in account's id, as the privacy notice says, and unlinks after sign-out. */
export function AnalyticsUser({ userId }: { userId: string | null }) {
  useEffect(() => {
    if (userId) identifyUser(userId);
    else forgetUser();
  }, [userId]);
  return null;
}
