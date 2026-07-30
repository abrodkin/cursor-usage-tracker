import { getAnomalyTimeline } from "@/lib/data";
import { getSpendAnalysisReport } from "@/lib/usage-analysis";
import { AnomaliesClient } from "./anomalies-client";

export const dynamic = "force-dynamic";

export default function AnomaliesPage() {
  let timeline;
  let spendCohort;
  try {
    timeline = getAnomalyTimeline(30);
    spendCohort = getSpendAnalysisReport(7000, 30);
  } catch {
    return (
      <div className="text-center py-20">
        <h1 className="text-2xl font-bold mb-4">Anomalies</h1>
        <p className="text-zinc-400">No data available yet. Run the collector first.</p>
      </div>
    );
  }

  return <AnomaliesClient timeline={timeline} spendCohort={spendCohort} />;
}
