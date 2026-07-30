"use client";

import Link from "next/link";
import type { UsagePatternFlag } from "@/lib/usage-analysis";

export interface SpendCohortRow {
  email: string;
  name: string;
  spend_usd: number;
  monthly_limit: number | null;
  spendDriver: string;
  spendDriverExplanation: string;
  topFlags: UsagePatternFlag[];
  p90_cache_read: number;
  avg_cost_per_request: number;
  total_requests: number;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString();
}

export function HighSpendCohortTable({ users }: { users: SpendCohortRow[] }) {
  if (users.length === 0) return null;

  return (
    <div className="bg-zinc-900 rounded-lg border border-zinc-800 overflow-hidden">
      <div className="px-4 py-2.5 border-b border-zinc-800">
        <h3 className="text-xs font-medium text-zinc-400">High spend cohort</h3>
        <p className="text-[10px] text-zinc-600 mt-0.5">
          Users at or above $70 cycle spend — context and efficiency signals
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-zinc-500 border-b border-zinc-800">
              <th className="text-left px-4 py-2 font-medium">User</th>
              <th className="text-right px-4 py-2 font-medium">Spend</th>
              <th className="text-left px-4 py-2 font-medium">Driver</th>
              <th className="text-right px-4 py-2 font-medium">P90 cache</th>
              <th className="text-right px-4 py-2 font-medium">$/req</th>
              <th className="text-right px-4 py-2 font-medium">Reqs</th>
              <th className="text-left px-4 py-2 font-medium">Flags</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.email} className="border-b border-zinc-800/50 hover:bg-zinc-800/30">
                <td className="px-4 py-2">
                  <Link
                    href={`/users/${encodeURIComponent(u.email)}`}
                    className="text-zinc-200 hover:text-teal-400"
                  >
                    {u.name}
                  </Link>
                </td>
                <td className="text-right px-4 py-2 font-mono text-zinc-300">
                  ${u.spend_usd.toFixed(0)}
                </td>
                <td
                  className="px-4 py-2 text-zinc-400 max-w-[140px] truncate"
                  title={u.spendDriverExplanation}
                >
                  {u.spendDriver.replace(/_/g, " ")}
                </td>
                <td className="text-right px-4 py-2 font-mono text-zinc-400">
                  {formatTokens(u.p90_cache_read)}
                </td>
                <td className="text-right px-4 py-2 font-mono text-zinc-400">
                  ${u.avg_cost_per_request.toFixed(2)}
                </td>
                <td className="text-right px-4 py-2 font-mono text-zinc-400">{u.total_requests}</td>
                <td className="px-4 py-2 text-[10px] text-zinc-500">
                  {u.topFlags.map((f) => f.replace(/_/g, " ")).join(", ") || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
