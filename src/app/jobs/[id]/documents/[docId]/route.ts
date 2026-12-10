import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getJobWithApplication } from "@/lib/services/applications";
import { renderDocumentText, type DocumentVersion } from "@/lib/services/documents";

export async function GET(_req: Request, ctx: RouteContext<"/jobs/[id]/documents/[docId]">) {
  const { id, docId } = await ctx.params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return new NextResponse("Not signed in", { status: 401 });
  const c = { supabase, userId: auth.user.id };
  const found = await getJobWithApplication(c, id);
  const { data } = await supabase.from("document_versions").select("*").eq("id", docId).eq("job_id", id).eq("user_id", auth.user.id).maybeSingle();
  const doc = data as DocumentVersion | null;
  if (!found || !doc || doc.status !== "approved") return new NextResponse("Not found", { status: 404 });
  const body = renderDocumentText(doc, found.job.title, found.job.company);
  const name = `${doc.kind}-${found.job.company}`.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  return new NextResponse(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="${name}.txt"`,
      "cache-control": "no-store",
    },
  });
}
