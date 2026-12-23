import "server-only";
import { redirect } from "next/navigation";
import { UserError } from "@/lib/services/types";

/** Adds ?ok= or ?err= to a path, keeping any #section at the end so the page opens there. */
export function withParam(path: string, key: string, value: string) {
  const [beforeHash, hash] = path.split("#");
  const [base, query = ""] = beforeHash.split("?");
  const params = new URLSearchParams(query);
  params.delete("ok");
  params.delete("err");
  params.set(key, value);
  return `${base}?${params.toString()}${hash ? `#${hash}` : ""}`;
}

/**
 * Run a form action, then go back to `back` with a short message. Expected user
 * mistakes are shown as messages; unexpected errors are logged without user data.
 */
export async function runAction(
  back: string,
  okMessage: string | (() => string),
  fn: () => Promise<unknown>,
  next?: string,
  nextFn?: () => string,
): Promise<never> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof UserError) redirect(withParam(back, "err", e.message));
    if (e instanceof Error && /account is being deleted/.test(e.message)) {
      redirect(withParam(back, "err", "Your account is being deleted, so changes are no longer saved. Finish deleting it on the Account page."));
    }
    console.error("[action failed]", back.split("?")[0], e instanceof Error ? e.message : "unknown");
    redirect(withParam(back, "err", "Something went wrong. Please try again."));
  }
  redirect(withParam(nextFn?.() ?? next ?? back, "ok", typeof okMessage === "function" ? okMessage() : okMessage));
}
