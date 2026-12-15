import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getSpoToolsStatus } from "@/lib/spo-tools-http";

export const dynamic = "force-dynamic";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const state = await getSpoToolsStatus();
  return NextResponse.json({ state });
}
