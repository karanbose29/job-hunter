"use client";

import { useState } from "react";

/** Copies text to the clipboard and says so (announced to screen readers). */
export function CopyButton({ text, label = "Copy", className = "btn" }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2500);
  }
  return (
    <button type="button" onClick={copy} className={className}>
      {state === "done" ? "Copied" : state === "failed" ? "Select and copy instead" : label}
      <span className="sr-only" aria-live="polite">{state === "done" ? " Copied to clipboard" : ""}</span>
    </button>
  );
}
