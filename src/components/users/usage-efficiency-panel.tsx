"use client";

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { formatDateTick } from "@/lib/date-utils";
import type { UsageAnalysisResult, UsagePatternFlag } from "@/lib/usage-analysis";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString();
}

const DRIVER_LABELS: Record<UsageAnalysisResult["spendDriver"], string> = {
  context_driven: "Context-driven",
  volume_driven: "Volume-driven",
  premium_model_driven: "Premium model",
  productive_high_volume: "Productive (high volume)",
  mixed: "Mixed factors",
};

const DRIVER_COLORS: Record<UsageAnalysisResult["spendDriver"], string> = {
  context_driven: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  volume_driven: "bg-orange-500/20 text-orange-300 border-orange-500/40",
  premium_model_driven: "bg-purple-500/20 text-purple-300 border-purple-500/40",
  productive_high_volume: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  mixed: "bg-zinc-700/50 text-zinc-300 border-zinc-600",
};

function flagColor(flag: UsagePatternFlag): string {
  if (flag === "productive_burst")
    return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  if (flag === "low_yield_churn" || flag === "cpp_velocity")
    return "bg-red-500/15 text-red-400 border-red-500/30";
  return "bg-amber-500/15 text-amber-400 border-amber-500/30";
}

export function UsageEfficiencyPanel({ analysis }: { analysis: UsageAnalysisResult }) {
  const chartData = analysis.context.dailyContext.map((d) => ({
    date: d.date,
    cache: d.avg_cache_read,
    spend: d.spend_cents / 100,
  }));

  return (
    <div className="bg-zinc-900 rounded-lg border border-zinc-800 overflow-hidden">
      <div className="px-4 py-2.5 border-b border-zinc-800">
        <h3 className="text-xs font-medium text-zinc-400">Usage Efficiency</h3>
        <p className="text-[10px] text-zinc-600 mt-0.5">
          Context length, work-type signals, and spend drivers (aggregate — not per-conversation)
        </p>
      </div>

      <div className="p-4 space-y-4">
        <div className="flex flex-wrap items-start gap-2">
          <span
            className={`text-[10px] px-2 py-0.5 rounded border font-medium ${DRIVER_COLORS[analysis.spendDriver]}`}
          >
            {DRIVER_LABELS[analysis.spendDriver]}
          </span>
          <p className="text-xs text-zinc-400 flex-1 min-w-[200px]">
            {analysis.spendDriverExplanation}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <MiniStat
            label="Avg cache read"
            value={formatTokens(analysis.context.avg_cache_read)}
            sub={`${analysis.context.cache_token_pct}% of tokens`}
          />
          <MiniStat
            label="P90 cache read"
            value={formatTokens(analysis.context.p90_cache_read)}
            sub="per request"
          />
          <MiniStat
            label="$/request"
            value={`$${analysis.context.avg_cost_per_request.toFixed(2)}`}
            sub={`team med $${analysis.context.team_median_cost_per_request.toFixed(2)}`}
          />
          <MiniStat
            label="Requests"
            value={String(analysis.context.total_requests)}
            sub={`$${(analysis.context.total_spend_cents / 100).toFixed(0)} total`}
          />
        </div>

        {chartData.length > 0 && (
          <div>
            <p className="text-[10px] text-zinc-500 mb-1">Daily avg cache read (context proxy)</p>
            <ResponsiveContainer width="100%" height={100}>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis
                  dataKey="date"
                  tickFormatter={formatDateTick}
                  tick={{ fontSize: 9, fill: "#71717a" }}
                />
                <YAxis
                  tick={{ fontSize: 9, fill: "#71717a" }}
                  width={36}
                  tickFormatter={(v: number) => formatTokens(v)}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0]?.payload as { cache: number; spend: number };
                    return (
                      <div className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs">
                        <div className="text-zinc-300">{String(label)}</div>
                        <div className="text-zinc-400">Cache: {formatTokens(p.cache)}</div>
                        <div className="text-zinc-400">Spend: ${p.spend.toFixed(2)}</div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="cache" fill="#0d9488" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {(analysis.workType.intents || analysis.workType.topFileExtensions.length > 0) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {analysis.workType.intents && (
              <div>
                <p className="text-[10px] text-zinc-500 mb-1">Conversation intent mix</p>
                <div className="space-y-1 text-xs">
                  <IntentRow label="Write Code" pct={analysis.workType.intents.write_code_pct} />
                  <IntentRow label="Ask" pct={analysis.workType.intents.ask_pct} />
                  <IntentRow label="Plan" pct={analysis.workType.intents.plan_pct} />
                </div>
              </div>
            )}
            {analysis.workType.topFileExtensions.length > 0 && (
              <div>
                <p className="text-[10px] text-zinc-500 mb-1">Top file types (accepted lines)</p>
                <div className="space-y-0.5 text-xs font-mono">
                  {analysis.workType.topFileExtensions.slice(0, 5).map((f) => (
                    <div key={f.file_extension} className="flex justify-between text-zinc-400">
                      <span>.{f.file_extension}</span>
                      <span>
                        {f.total_lines_accepted.toLocaleString()}{" "}
                        <span className="text-zinc-600">({f.share_pct}%)</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {analysis.flags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {analysis.flags.map((flag) => (
              <span
                key={flag}
                title={analysis.flagDescriptions[flag]}
                className={`text-[10px] px-1.5 py-0.5 rounded border cursor-help ${flagColor(flag)}`}
              >
                {flag.replace(/_/g, " ")}
              </span>
            ))}
          </div>
        )}

        {analysis.recommendations.length > 0 && (
          <div>
            <p className="text-[10px] text-zinc-500 mb-1">Recommendations</p>
            <ul className="text-xs text-zinc-400 space-y-1 list-disc list-inside">
              {analysis.recommendations.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function MiniStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-zinc-800/40 rounded px-2 py-1.5">
      <div className="text-[10px] text-zinc-500">{label}</div>
      <div className="text-sm font-semibold text-zinc-100">{value}</div>
      {sub && <div className="text-[10px] text-zinc-600">{sub}</div>}
    </div>
  );
}

function IntentRow({ label, pct }: { label: string; pct: number }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-zinc-400 w-20">{label}</span>
      <div className="flex-1 h-1.5 bg-zinc-800 rounded-full overflow-hidden">
        <div
          className="h-full bg-teal-600/80 rounded-full"
          style={{ width: `${Math.min(pct, 100)}%` }}
        />
      </div>
      <span className="text-zinc-500 w-10 text-right font-mono">{pct}%</span>
    </div>
  );
}
