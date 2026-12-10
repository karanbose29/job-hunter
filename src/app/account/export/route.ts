import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { exportAll } from "@/lib/services/account";

export async function GET() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return new NextResponse("Not signed in", { status: 401 });
  const payload = await exportAll({ supabase, userId: data.user.id });
  return new NextResponse(JSON.stringify(payload, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="job-hunter-export-${new Date().toISOString().slice(0, 10)}.json"`,
      "cache-control": "no-store",
    },
  });
}
