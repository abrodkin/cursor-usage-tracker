import { NextResponse } from "next/server";
import { getSpendAnalysisReport } from "@/lib/usage-analysis";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const threshold = parseInt(searchParams.get("threshold") ?? "7000", 10);
  const days = parseInt(searchParams.get("days") ?? "30", 10);

  try {
    const report = getSpendAnalysisReport(threshold, days);
    return NextResponse.json({ threshold_cents: threshold, days, users: report });
  } catch {
    return NextResponse.json({ error: "Spend analysis unavailable" }, { status: 404 });
  }
}
