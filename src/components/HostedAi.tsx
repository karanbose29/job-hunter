"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { HostedCopy } from "@/lib/ai/hosted-copy";

/** Who Job Hunter's AI is now (chosen on /admin), for the agreement screens. Set once by the layout. */
const Ctx = createContext<HostedCopy | null>(null);

export function HostedAi({ copy, children }: { copy: HostedCopy; children: ReactNode }) {
  return <Ctx value={copy}>{children}</Ctx>;
}

/** The words for Job Hunter's AI now. Gemini's, if no layout set them (tests, stories). */
export function useHostedAi(): HostedCopy {
  return useContext(Ctx) ?? {
    name: "Google's Gemini", to: "Google",
    terms: "We use Google's paid service. Under its terms Google does not use what we send, or the drafts, to improve its products, and keeps logs for a limited time to detect misuse.",
    where: "Google may process them outside India.",
  };
}
