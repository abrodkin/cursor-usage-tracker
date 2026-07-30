import { NextResponse } from "next/server";
import { analyzeUserUsage } from "@/lib/usage-analysis";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ email: string }> }) {
  const { email: raw } = await params;
  const email = decodeURIComponent(raw);
  const url = new URL(request.url);
  const days = parseInt(url.searchParams.get("days") ?? "30", 10);

  try {
    const analysis = analyzeUserUsage(email, days);
    return NextResponse.json(analysis);
  } catch {
    return NextResponse.json({ error: "Analysis unavailable" }, { status: 404 });
  }
}
