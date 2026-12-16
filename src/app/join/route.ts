import type { NextRequest } from "next/server";
import { join } from "./join";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return join(request, "");
}
