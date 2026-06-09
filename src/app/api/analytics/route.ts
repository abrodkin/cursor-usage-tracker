import { NextResponse } from "next/server";
import {
  getAnalyticsDAU,
  resolveModelSummary,
  getAnalyticsAgentEditsTrend,
  getAnalyticsTabsTrend,
  getAnalyticsMCPSummary,
  getAnalyticsCommandsSummary,
  getAnalyticsFileExtensionsSummary,
  getAnalyticsClientVersionsSummary,
  getUsersByClientVersion,
  getPlanExhaustionStats,
  getModelEfficiency,
  getGroupsWithMembers,
  getRepoAIAttribution,
} from "@/lib/data";

export const dynamic = "force-dynamic";

function resolveGroupEmails(group: string): string[] | undefined {
  if (!group || group === "all") return undefined;
  const groups = getGroupsWithMembers();

  if (group.startsWith("parent:")) {
    const prefix = group.replace("parent:", "");
    const emails = new Set<string>();
    for (const g of groups) {
      if (g.name === prefix || g.name.startsWith(prefix + " > ")) {
        for (const e of g.emails) emails.add(e);
      }
    }
    return emails.size > 0 ? [...emails] : undefined;
  }

  const found = groups.find((g) => g.id === group);
  return found?.emails.length ? found.emails : undefined;
}

export function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get("days") ?? "30", 10);
  const group = searchParams.get("group") ?? "all";
  const emails = resolveGroupEmails(group);

  try {
    const modelData = resolveModelSummary(days);
    return NextResponse.json({
      dau: getAnalyticsDAU(days),
      modelSummary: modelData.summary,
      modelTrend: modelData.trend,
      modelSource: modelData.source,
      agentEdits: getAnalyticsAgentEditsTrend(days),
      tabs: getAnalyticsTabsTrend(days),
      mcp: getAnalyticsMCPSummary(days, emails),
      commands: getAnalyticsCommandsSummary(days, emails),
      fileExtensions: getAnalyticsFileExtensionsSummary(days),
      clientVersions: getAnalyticsClientVersionsSummary(),
      versionUsers: getUsersByClientVersion(),
      planExhaustion: getPlanExhaustionStats(emails),
      modelEfficiency: getModelEfficiency(emails),
      repoAttribution: getRepoAIAttribution(days, emails),
    });
  } catch {
    return NextResponse.json({ error: "No analytics data yet" }, { status: 404 });
  }
}
