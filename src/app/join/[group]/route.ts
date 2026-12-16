import type { NextRequest } from "next/server";
import { join } from "../join";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, ctx: RouteContext<"/join/[group]">) {
  const { group } = await ctx.params;
  return join(request, group);
}
