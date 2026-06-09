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
  getModelEfficiency,
  getPlanExhaustionStats,
  getGroupsWithMembers,
  getRepoAIAttribution,
} from "@/lib/data";
import { InsightsClient } from "./insights-client";

export const dynamic = "force-dynamic";

export default function InsightsPage() {
  try {
    const modelData = resolveModelSummary(30);
    const data = {
      dau: getAnalyticsDAU(30),
      modelSummary: modelData.summary,
      modelTrend: modelData.trend,
      modelSource: modelData.source,
      agentEdits: getAnalyticsAgentEditsTrend(30),
      tabs: getAnalyticsTabsTrend(30),
      mcp: getAnalyticsMCPSummary(30),
      commands: getAnalyticsCommandsSummary(30),
      fileExtensions: getAnalyticsFileExtensionsSummary(30),
      clientVersions: getAnalyticsClientVersionsSummary(),
      versionUsers: getUsersByClientVersion(),
      modelEfficiency: getModelEfficiency(),
      planExhaustion: getPlanExhaustionStats(),
      repoAttribution: getRepoAIAttribution(30),
    };

    const groups = getGroupsWithMembers();

    return <InsightsClient initialData={data} groups={groups} />;
  } catch {
    return (
      <div className="text-center py-20">
        <h1 className="text-2xl font-bold mb-4">Team Insights</h1>
        <p className="text-zinc-400 mb-8">
          No analytics data collected yet. Run the collector first:
        </p>
        <code className="bg-zinc-800 px-4 py-2 rounded-lg text-sm">npm run collect</code>
      </div>
    );
  }
}
