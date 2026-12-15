"use client";
import type { ImportRow, ImportSource } from "@/lib/referrals";

/**
 * A contacts file kept in this browser only, so new matches can be offered when the candidate's
 * search changes. It is never sent anywhere as a whole; only the people chosen are imported.
 * Kept per account, so two people on one computer do not see each other's file.
 */
export type KeptFile = {
  source: ImportSource;
  savedAt: string;
  rows: Pick<ImportRow, "name" | "company" | "title" | "email" | "profile_url">[];
  /** The target companies the candidate last said no to, so the offer comes back only when they change. */
  declinedFor?: string;
};

const DB = "job-hunter", STORE = "kept-files";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = act(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export const keptFileKey = (userId: string) => `contacts:${userId}`;
export async function readKeptFile(userId: string): Promise<KeptFile | null> {
  if (typeof indexedDB === "undefined") return null;
  return ((await run("readonly", (s) => s.get(keptFileKey(userId)))) as KeptFile | undefined) ?? null;
}
export async function keepFile(userId: string, file: KeptFile): Promise<void> {
  await run("readwrite", (s) => s.put(file, keptFileKey(userId)));
}
export async function forgetFile(userId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await run("readwrite", (s) => s.delete(keptFileKey(userId)));
}
/** The target companies as one string, to tell when they change. */
export const targetsSig = (keys: Iterable<string>) => [...keys].sort().join("|");
