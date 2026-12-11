import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { renderCvDocx, renderDocumentDocx } from "@/lib/docx";
import { cvText } from "@/lib/cv/assemble";
import { profileDataSchema } from "@/lib/profile";
import { getJobWithApplication } from "@/lib/services/applications";
import { cvForDocument, renderDocumentText, type DocumentVersion } from "@/lib/services/documents";
import { isUuid, maybe } from "@/lib/services/types";

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Download an approved document as plain text (default) or Word (?format=docx). For a CV wording
 * sheet, ?format=cv (Word) or cv-txt gives the complete CV with its accepted lines applied.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/jobs/[id]/documents/[docId]">) {
  const { id, docId } = await ctx.params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return new NextResponse("Not signed in", { status: 401 });
  const c = { supabase, userId: auth.user.id };
  if (!isUuid(docId)) return new NextResponse("Not found", { status: 404 });
  const found = await getJobWithApplication(c, id);
  // A failed read throws (a 500 the candidate can retry), rather than looking like "not found".
  const doc = maybe(await supabase.from("document_versions").select("*").eq("id", docId).eq("job_id", id).eq("user_id", auth.user.id).maybeSingle(), "load document") as DocumentVersion | null;
  if (!found || !doc || doc.status !== "approved") return new NextResponse("Not found", { status: 404 });
  const name = `${doc.kind}-${found.job.company}`.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
  const headers = { "cache-control": "no-store" };

  const format = req.nextUrl.searchParams.get("format");
  if (format === "cv" || format === "cv-txt") {
    if (doc.kind !== "cv_wording") return new NextResponse("Not found", { status: 404 });
    const { cv, profileVersion } = await cvForDocument(c, doc);
    const job = doc.content.job ?? { title: found.job.title, company: found.job.company };
    const file = `cv-${cv.name || "candidate"}-${job.company}`.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
    if (format === "cv-txt") {
      return new NextResponse(cvText(cv), { headers: { ...headers, "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="${file}.txt"` } });
    }
    const out = await renderCvDocx(cv, {
      title: `CV: ${cv.name}`.trim(),
      description: `Assembled in Job Hunter from approved profile version ${profileVersion} and ${cv.applied} approved wording change(s) for ${job.title}, ${job.company}.`,
    });
    return new NextResponse(new Uint8Array(out), { headers: { ...headers, "content-type": DOCX_TYPE, "content-disposition": `attachment; filename="${file}.docx"` } });
  }

  if (format === "docx") {
    // The letter is signed with the details from the profile version it was written from.
    const pv = maybe(await supabase.from("profile_versions").select("data").eq("id", doc.profile_version_id).eq("user_id", auth.user.id).maybeSingle(), "load profile version") as { data: unknown } | null;
    const profile = profileDataSchema.parse(pv?.data ?? {});
    const file = await renderDocumentDocx(doc, found.job.title, found.job.company, profile);
    return new NextResponse(new Uint8Array(file), {
      headers: { ...headers, "content-type": DOCX_TYPE, "content-disposition": `attachment; filename="${name}.docx"` },
    });
  }

  return new NextResponse(renderDocumentText(doc, found.job.title, found.job.company), {
    headers: { ...headers, "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="${name}.txt"` },
  });
}
