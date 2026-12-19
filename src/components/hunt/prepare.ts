import type { BatchSummary, PackageResult } from "@/lib/services/hunt";

/** `hosted`: it was Job Hunter's AI that failed, not the candidate's own key. */
export type Failure = { status: number; message: string; hosted?: boolean };
type Answer<T> = { ok: true; value: T } | ({ ok: false } & Failure);

async function post<T>(body: object): Promise<Answer<T>> {
  try {
    const res = await fetch("/api/hunt/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (res.ok && data) return { ok: true, value: data as T };
    return { ok: false, status: res.status, message: typeof data?.error === "string" ? data.error : "Something went wrong. Please try again.", hosted: data?.hosted === true };
  } catch {
    return { ok: false, status: 0, message: "The connection dropped. Anything already prepared is in Ready for review; reload to check." };
  }
}

const agreed = (agree: boolean) => (agree ? { agree: true } : {});

/** POST /api/hunt/prepare from the Hunt page. */
export const prepareJob = (jobId: string, questions?: string[], agree = false) => post<PackageResult>({ jobId, ...(questions?.length ? { questions } : {}), ...agreed(agree) });
/** The same, starting from a similar package the candidate already has. */
export const adaptJob = (jobId: string, donorApplicationId: string, agree = false) => post<PackageResult>({ jobId, donorApplicationId, ...agreed(agree) });
export const prepareBatch = (batchLimit: number, agree = false, sort: "fit" | "pay" = "fit") => post<BatchSummary>({ batchLimit, sort, ...agreed(agree) });
