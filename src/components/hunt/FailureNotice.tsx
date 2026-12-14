import Link from "next/link";
import type { Failure } from "./prepare";

/** Why a run failed and what to do next: 429 is the monthly limit, 422 the AI provider. */
export function FailureNotice({ failure }: { failure: Failure }) {
  return (
    <div role="alert" className="notice notice-err space-y-1">
      <p>{failure.message}</p>
      {failure.status === 422 && (failure.hosted ? <p>This run was not counted.</p>
        : <p>This run was not counted. You can try again, <Link href="/account#ai-engine" className="underline">check your AI key</Link>, or prepare the job with your own AI app.</p>
      )}
    </div>
  );
}
