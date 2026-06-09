"use client";

import { useMemo, useState } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { formatDateLabel, formatDateTick } from "@/lib/date-utils";
import { shortModel } from "@/lib/format-utils";

const COLORS = [
  "#0d9488",
  "#3b82f6",
  "#6366f1",
  "#a855f7",
  "#84cc16",
  "#eab308",
  "#b45309",
  "#dc2626",
];

export interface ModelCostRow {
  model: string;
  users: number;
  avg_spend: number;
  total_spend: number;
  spend_cents?: number;
  total_tokens?: number;
  total_reqs: number;
  emails: string[];
}

export interface ModelDailyUsageRow {
  date: string;
  model: string;
  spend_cents: number;
  tokens: number;
  requests: number;
}

type ModelUsageMetric = "spend" | "tokens";
type TableMode = "day" | "period";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

function metricValue(
  row: { spend_cents: number; tokens: number },
  metric: ModelUsageMetric,
): number {
  return metric === "spend" ? row.spend_cents / 100 : row.tokens;
}

function formatMetricValue(value: number, metric: ModelUsageMetric): string {
  return metric === "spend" ? `$${value.toFixed(2)}` : formatTokens(value);
}

interface ModelUsagePanelProps {
  modelCosts: ModelCostRow[];
  modelDailyUsage: ModelDailyUsageRow[];
  timeLabel: string;
  activeModel: string | null;
  onModelFilter: (model: string, emails: string[]) => void;
}

export function ModelUsagePanel({
  modelCosts,
  modelDailyUsage,
  timeLabel,
  activeModel,
  onModelFilter,
}: ModelUsagePanelProps) {
  const [metric, setMetric] = useState<ModelUsageMetric>("spend");
  const [tableMode, setTableMode] = useState<TableMode>("day");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const topModels = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of modelDailyUsage) {
      totals.set(row.model, (totals.get(row.model) ?? 0) + metricValue(row, metric));
    }
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7)
      .map(([model]) => model);
  }, [modelDailyUsage, metric]);

  const chartSeries = useMemo(() => [...topModels, "other"], [topModels]);

  const { chartData, dailyByDate } = useMemo(() => {
    const dailyMap = new Map<string, ModelDailyUsageRow[]>();
    for (const row of modelDailyUsage) {
      const list = dailyMap.get(row.date) ?? [];
      list.push(row);
      dailyMap.set(row.date, list);
    }

    const dates = [...dailyMap.keys()].sort();
    const cumulative: Record<string, number> = {};
    for (const key of chartSeries) cumulative[key] = 0;

    const chartData = dates.map((date) => {
      const dayRows = dailyMap.get(date) ?? [];
      const dailyTotals: Record<string, number> = {};
      for (const key of chartSeries) dailyTotals[key] = 0;

      for (const row of dayRows) {
        const val = metricValue(row, metric);
        const key = topModels.includes(row.model) ? row.model : "other";
        cumulative[key] = (cumulative[key] ?? 0) + val;
        dailyTotals[key] = (dailyTotals[key] ?? 0) + val;
      }

      const point: Record<string, string | number> = { date };
      let cumulativeTotal = 0;
      for (const key of chartSeries) {
        point[key] = cumulative[key] ?? 0;
        point[`_daily_${key}`] = dailyTotals[key] ?? 0;
        cumulativeTotal += cumulative[key] ?? 0;
      }
      point._cumulative = cumulativeTotal;
      point._dailyTotal = Object.values(dailyTotals).reduce((s, v) => s + v, 0);
      return point;
    });

    return { chartData, dailyByDate: dailyMap };
  }, [modelDailyUsage, metric, topModels, chartSeries]);

  const effectiveDate = useMemo(() => {
    if (selectedDate && dailyByDate.has(selectedDate)) return selectedDate;
    const dates = [...dailyByDate.keys()].sort();
    return dates.length > 0 ? dates[dates.length - 1] : null;
  }, [selectedDate, dailyByDate]);

  const tableRows = useMemo(() => {
    if (tableMode === "period") {
      return modelCosts
        .filter((d) => d.total_reqs > 0)
        .map((d) => ({
          model: d.model,
          spendCents: d.spend_cents ?? d.total_spend * 100,
          tokens: d.total_tokens ?? 0,
          requests: d.total_reqs,
          users: d.users,
          emails: d.emails,
        }))
        .sort((a, b) => (metric === "spend" ? b.spendCents - a.spendCents : b.tokens - a.tokens));
    }

    if (!effectiveDate) return [];
    const dayRows = dailyByDate.get(effectiveDate) ?? [];
    return dayRows
      .map((r) => ({
        model: r.model,
        spendCents: r.spend_cents,
        tokens: r.tokens,
        requests: r.requests,
        users: 0,
        emails: [] as string[],
      }))
      .sort((a, b) => (metric === "spend" ? b.spendCents - a.spendCents : b.tokens - a.tokens));
  }, [tableMode, modelCosts, effectiveDate, dailyByDate, metric]);

  const tableTotal = useMemo(() => {
    if (metric === "spend") {
      return tableRows.reduce((s, r) => s + r.spendCents, 0) / 100;
    }
    return tableRows.reduce((s, r) => s + r.tokens, 0);
  }, [tableRows, metric]);

  const tableTitle =
    tableMode === "period"
      ? `Period total (${timeLabel})`
      : effectiveDate
        ? formatDateLabel(effectiveDate)
        : "No daily data";

  return (
    <div className="bg-zinc-900 rounded-lg border border-zinc-800 p-4">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div>
          <h3 className="text-xs font-medium text-zinc-400">Model Usage</h3>
          <p className="text-[10px] text-zinc-500 mt-0.5">Last {timeLabel} · calendar days</p>
        </div>
        <div className="flex rounded-md border border-zinc-700 overflow-hidden text-[10px]">
          {(["spend", "tokens"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMetric(m)}
              className={`px-2 py-1 capitalize ${metric === m ? "bg-zinc-700 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {chartData.length > 0 ? (
        <ResponsiveContainer width="100%" height={140}>
          <AreaChart
            data={chartData}
            onClick={(state) => {
              const date = state?.activeLabel;
              if (typeof date === "string") setSelectedDate(date);
            }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
            <XAxis
              dataKey="date"
              tickFormatter={formatDateTick}
              tick={{ fontSize: 9, fill: "#71717a" }}
            />
            <YAxis
              tick={{ fontSize: 9, fill: "#71717a" }}
              width={36}
              tickFormatter={(v: number) =>
                metric === "spend"
                  ? v >= 1000
                    ? `$${(v / 1000).toFixed(0)}K`
                    : `$${Math.round(v)}`
                  : formatTokens(v)
              }
            />
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length || !label) return null;
                const point = payload[0]?.payload as Record<string, number>;
                const dailyItems = chartSeries
                  .map((key, i) => ({
                    key,
                    color: COLORS[i % COLORS.length] ?? "#71717a",
                    daily: point[`_daily_${key}`] ?? 0,
                  }))
                  .filter((item) => item.daily > 0)
                  .sort((a, b) => b.daily - a.daily);
                const dailyTotal = point._dailyTotal ?? 0;
                const cumulativeTotal = point._cumulative ?? 0;

                return (
                  <div className="bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs shadow-lg max-w-xs">
                    <div className="text-zinc-300 font-medium">
                      {formatDateLabel(String(label))}
                    </div>
                    <div className="text-[10px] text-zinc-500 mb-1.5">Daily breakdown</div>
                    {dailyItems.map((item) => (
                      <div key={item.key} className="flex items-center gap-2 py-0.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="text-zinc-400 truncate" title={item.key}>
                          {item.key === "other" ? "other" : shortModel(item.key)}
                        </span>
                        <span className="ml-auto font-mono text-zinc-200">
                          {formatMetricValue(item.daily, metric)}
                        </span>
                        <span className="font-mono text-zinc-500 w-10 text-right">
                          {dailyTotal > 0 ? `${((item.daily / dailyTotal) * 100).toFixed(1)}%` : ""}
                        </span>
                      </div>
                    ))}
                    <div className="border-t border-zinc-700 mt-1.5 pt-1.5 space-y-0.5">
                      <div className="flex justify-between text-zinc-400">
                        <span>Daily total</span>
                        <span className="font-mono text-zinc-200">
                          {formatMetricValue(dailyTotal, metric)}
                        </span>
                      </div>
                      <div className="flex justify-between text-zinc-400">
                        <span>Cumulative total</span>
                        <span className="font-mono text-zinc-200">
                          {formatMetricValue(cumulativeTotal, metric)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              }}
            />
            {chartSeries.map((key, i) => (
              <Area
                key={key}
                type="monotone"
                dataKey={key}
                stackId="1"
                stroke={COLORS[i % COLORS.length] ?? "#71717a"}
                fill={COLORS[i % COLORS.length] ?? "#71717a"}
                fillOpacity={0.45}
                name={key === "other" ? "other" : shortModel(key)}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <div className="text-center text-zinc-500 text-xs py-6">
          No model usage data for this period
        </div>
      )}

      <div className="flex items-center justify-between gap-2 mt-2 mb-1">
        <p className="text-[10px] text-zinc-500">{tableTitle}</p>
        <div className="flex rounded-md border border-zinc-800 overflow-hidden text-[10px]">
          {(["day", "period"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setTableMode(mode)}
              className={`px-2 py-0.5 capitalize ${tableMode === mode ? "bg-zinc-800 text-zinc-200" : "text-zinc-500 hover:text-zinc-300"}`}
            >
              {mode === "day" ? "Selected day" : "Period"}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-y-auto max-h-[160px]">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-zinc-900">
            <tr className="text-zinc-500 border-b border-zinc-800">
              <th className="text-left py-1 font-medium">Model</th>
              <th className="text-right py-1 font-medium">
                {metric === "spend" ? "Spend" : "Tokens"}
              </th>
              <th className="text-right py-1 font-medium">Share</th>
              {tableMode === "period" && (
                <>
                  <th className="text-right py-1 font-medium">Users</th>
                  <th className="text-right py-1 font-medium">$/req</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {tableRows.map((row) => {
              const value = metric === "spend" ? row.spendCents / 100 : row.tokens;
              const sharePct = tableTotal > 0 ? (value / tableTotal) * 100 : 0;
              const costPerReq = row.requests > 0 ? row.spendCents / 100 / row.requests : 0;
              return (
                <tr
                  key={row.model}
                  className={`border-b border-zinc-800/30 hover:bg-zinc-800/30 ${activeModel === row.model ? "bg-purple-500/10" : ""}`}
                >
                  <td className="py-1 text-zinc-300 font-mono" title={row.model}>
                    {shortModel(row.model)}
                  </td>
                  <td className="text-right py-1 font-mono text-zinc-300">
                    {metric === "spend"
                      ? `$${(row.spendCents / 100).toFixed(2)}`
                      : formatTokens(row.tokens)}
                  </td>
                  <td className="text-right py-1 font-mono text-zinc-400">
                    {sharePct.toFixed(1)}%
                  </td>
                  {tableMode === "period" && (
                    <>
                      <td className="text-right py-1">
                        <button
                          type="button"
                          onClick={() => onModelFilter(row.model, row.emails)}
                          className={`font-mono cursor-pointer hover:text-purple-300 transition-colors ${activeModel === row.model ? "text-purple-400 font-bold" : "text-zinc-400"}`}
                        >
                          {row.users}
                        </button>
                      </td>
                      <td className="text-right py-1 font-mono text-zinc-500">
                        ${costPerReq.toFixed(2)}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
