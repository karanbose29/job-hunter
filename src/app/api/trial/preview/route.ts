import { cvFileProblem } from "@/lib/cv/file-check";
import { PREVIEW_MAX_CV_BYTES } from "@/lib/cv/formats";
import { extractCvText, inspectCv, sniffCvType } from "@/lib/cv/parse";
import { clientIp, rateLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { previewMatches } from "@/lib/services/match-preview";
import { sourcesEnabled } from "@/lib/services/sources";
import { record } from "@/lib/usage";

export const maxDuration = 30;

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "cache-control": "private, no-store", ...headers } });

const limit = rateLimiter(5, 60 * 60 * 1000);

/**
 * Five open roles for a visitor's CV, with no account. The file is read in memory and dropped:
 * nothing is written to the database or storage, and nothing from it is logged.
 * 400 no file or too large; 403 another site; 415 not a CV format; 422 unreadable; 429 five an hour.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Cross-site requests are not accepted." }, 403);
  if (!sourcesEnabled()) return json({ error: "The preview is not available right now." }, 503);
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) return json({ error: "Send the CV as a file." }, 415);
  // Refuse an oversized body before reading it; 64 KB covers the form's own headers.
  if (Number(req.headers.get("content-length") ?? 0) > PREVIEW_MAX_CV_BYTES + 64 * 1024) return json({ error: "This file is too large. The limit is 4 MB." }, 400);

  let file: FormDataEntryValue | null;
  try {
    file = (await req.formData()).get("cv");
  } catch {
    return json({ error: "The file did not arrive in one piece. Try again." }, 400);
  }
  if (!(file instanceof File)) return json({ error: "Choose your CV first." }, 400);
  const problem = cvFileProblem(file, PREVIEW_MAX_CV_BYTES);
  if (problem) return json({ error: problem.message }, problem.kind === "type" ? 415 : 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffCvType(bytes);
  if (!mime) return json({ error: "This file's contents are not a CV format we can read. Save it as PDF or Word and try again." }, 415);

  // Counted only now, so a wrong file does not use up a try; reading the CV is the costly part.
  const wait = limit.take(clientIp(req));
  if (wait) return json({ error: "You've used this hour's 5 free previews. Create a free account to keep matching." }, 429, { "retry-after": String(wait) });

  const unsafe = inspectCv(bytes, mime);
  if (unsafe) return json({ error: unsafe }, 415);
  const cv = await extractCvText(bytes, mime);
  await record(null, "preview_tried", { result: cv.status === "parsed" ? "read" : "unreadable" });
  if (cv.status !== "parsed") {
    return json({ error: cv.status === "no_text" ? "There is no text in this file. It may be a scan: export your CV as a PDF from Word or Google Docs." : "We couldn't read this file. Try another format, such as PDF or .docx." }, 422);
  }
  try {
    return json(await previewMatches(cv.text));
  } catch (e) {
    // The message is ours (a database error code), never CV text.
    console.error("match preview:", e instanceof Error ? e.message : "failed");
    return json({ error: "We couldn't reach the job list just now. Try again in a minute." }, 503);
  }
}
