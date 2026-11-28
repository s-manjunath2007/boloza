import { NextResponse } from "next/server";
import { publicStatus } from "@/lib/config";

export const dynamic = "force-dynamic";

/** Which features are configured. Booleans only — never key material. */
export function GET() {
  return NextResponse.json(publicStatus(), { headers: { "Cache-Control": "no-store" } });
}
