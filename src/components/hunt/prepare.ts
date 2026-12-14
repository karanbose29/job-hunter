import type { BatchSummary, PackageResult } from "@/lib/services/hunt";

export type Failure = { status: number; message: string };
type Answer<T> = { ok: true; value: T } | ({ ok: false } & Failure);

async function post<T>(body: object): Promise<Answer<T>> {
  try {
    const res = await fetch("/api/hunt/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (res.ok && data) return { ok: true, value: data as T };
    return { ok: false, status: res.status, message: typeof data?.error === "string" ? data.error : "Something went wrong. Please try again." };
  } catch {
    return { ok: false, status: 0, message: "The connection dropped. Anything already prepared is in Ready for review; reload to check." };
  }
}

/** POST /api/hunt/prepare from the Hunt page. */
export const prepareJob = (jobId: string, questions?: string[]) => post<PackageResult>({ jobId, ...(questions?.length ? { questions } : {}) });
/** The same, starting from a similar package the candidate already has. */
export const adaptJob = (jobId: string, donorApplicationId: string) => post<PackageResult>({ jobId, donorApplicationId });
export const prepareBatch = (batchLimit: number) => post<BatchSummary>({ batchLimit });
