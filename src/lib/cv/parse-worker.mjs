// Runs one CV extraction in a worker thread, so the app can stop it with worker.terminate()
// when it takes too long or uses too much memory (see runExtraction in parse.ts).
import { parentPort, workerData } from "node:worker_threads";
import { extractText } from "./extract-core.mjs";

const { bytes, ext, limits } = workerData;
extractText(new Uint8Array(bytes), ext, limits).then(
  (result) => parentPort?.postMessage(result),
  (e) => parentPort?.postMessage({ status: "failed", text: "", reason: e instanceof Error ? e.message : "Could not read file" }),
);
