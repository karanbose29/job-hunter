import type { NextRequest } from "next/server";
import { join } from "../../join/join";

export const dynamic = "force-dynamic";

/** A personal invite sent from /admin. Works once; sign-up checks it. */
export async function GET(request: NextRequest, ctx: RouteContext<"/invite/[code]">) {
  const { code } = await ctx.params;
  return join(request, "", code);
}
