import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { assembleCv, cvText } from "@/lib/cv/assemble";
import { renderCvDocx } from "@/lib/docx";
import { getApprovedProfile } from "@/lib/services/profile";

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The CV from the latest approved profile, with no job-specific changes: Word (default) or ?format=txt. */
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return new NextResponse("Not signed in", { status: 401 });
  const profile = await getApprovedProfile({ supabase, userId: auth.user.id });
  // Opened from the menu before a profile is approved: go and approve one rather than see an error.
  // A relative address, so the browser stays on the host it used (and keeps its sign-in cookie).
  if (!profile) return new NextResponse(null, { status: 303, headers: { location: "/profile" } });
  const cv = assembleCv(profile.data);
  const name = `cv-${cv.name || "candidate"}`.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
  const headers = { "cache-control": "no-store" };
  if (req.nextUrl.searchParams.get("format") === "txt") {
    return new NextResponse(cvText(cv), { headers: { ...headers, "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="${name}.txt"` } });
  }
  const file = await renderCvDocx(cv, { title: `CV: ${cv.name}`.trim(), description: `Assembled in Job Hunter from approved profile version ${profile.version}.` });
  return new NextResponse(new Uint8Array(file), { headers: { ...headers, "content-type": DOCX_TYPE, "content-disposition": `attachment; filename="${name}.docx"` } });
}
