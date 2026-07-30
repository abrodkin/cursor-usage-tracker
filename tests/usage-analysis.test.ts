import { describe, it, expect } from "vitest";
import {
  clusterSessions,
  detectPatternFlags,
  classifySpendDriver,
  buildRecommendations,
  totalTokens,
  percentile,
  type UsageEventRow,
} from "@/lib/usage-analysis";

function event(ts: number, cache: number, cost = 50, model = "composer-2.5"): UsageEventRow {
  return {
    timestamp: String(ts),
    model,
    cost_cents: cost,
    input_tokens: 1000,
    output_tokens: 500,
    cache_read_tokens: cache,
    cache_write_tokens: 100,
  };
}

describe("clusterSessions", () => {
  it("groups events within 45 minutes into one session", () => {
    const base = Date.now();
    const events = [
      event(base, 100_000),
      event(base + 10 * 60_000, 200_000),
      event(base + 20 * 60_000, 400_000),
    ];
    const sessions = clusterSessions(events);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.eventCount).toBe(3);
    expect(sessions[0]?.lastCacheRead).toBe(400_000);
  });

  it("splits sessions when gap exceeds 45 minutes", () => {
    const base = Date.now();
    const events = [event(base, 100_000), event(base + 60 * 60_000, 200_000)];
    const sessions = clusterSessions(events);
    expect(sessions).toHaveLength(2);
  });
});

describe("detectPatternFlags", () => {
  it("flags context_bloat for high cache share", () => {
    const flags = detectPatternFlags({
      cache_token_pct: 90,
      avg_cache_read: 800_000,
      sessions: [],
      intentMix: null,
      agent_requests: 10,
      active_days: 2,
      lines_per_request: 50,
      accept_rate_pct: 95,
      md_accept_ratio: 10,
      cpp_share_pct: 40,
      max_cpp_lines_per_day: 100,
      premium_spend_pct: 30,
      ask_mode_usage: 5,
      outlier_event_count: 0,
    });
    expect(flags).toContain("context_bloat");
  });

  it("flags discussion_heavy for Megan-like volume pattern", () => {
    const flags = detectPatternFlags({
      cache_token_pct: 80,
      avg_cache_read: 200_000,
      sessions: [],
      intentMix: null,
      agent_requests: 200,
      active_days: 5,
      lines_per_request: 4,
      accept_rate_pct: 70,
      md_accept_ratio: 20,
      cpp_share_pct: 5,
      max_cpp_lines_per_day: 0,
      premium_spend_pct: 90,
      ask_mode_usage: 0,
      outlier_event_count: 0,
    });
    expect(flags).toContain("discussion_heavy");
    expect(flags).toContain("no_ask_mode");
  });

  it("flags productive_burst for high accept and lines", () => {
    const flags = detectPatternFlags({
      cache_token_pct: 88,
      avg_cache_read: 1_500_000,
      sessions: [],
      intentMix: null,
      agent_requests: 50,
      active_days: 4,
      lines_per_request: 80,
      accept_rate_pct: 98,
      md_accept_ratio: 15,
      cpp_share_pct: 50,
      max_cpp_lines_per_day: 500,
      premium_spend_pct: 85,
      ask_mode_usage: 0,
      outlier_event_count: 2,
    });
    expect(flags).toContain("productive_burst");
  });
});

describe("classifySpendDriver", () => {
  it("prefers productive_high_volume when productive_burst present", () => {
    const result = classifySpendDriver({
      flags: ["productive_burst", "context_bloat"],
      cache_token_pct: 90,
      avg_cache_read: 1_200_000,
      total_requests: 50,
      premium_spend_pct: 80,
      lines_per_request: 60,
      accept_rate_pct: 98,
    });
    expect(result.driver).toBe("productive_high_volume");
  });

  it("classifies context_driven for cache-heavy usage", () => {
    const result = classifySpendDriver({
      flags: ["context_bloat"],
      cache_token_pct: 92,
      avg_cache_read: 1_000_000,
      total_requests: 40,
      premium_spend_pct: 40,
      lines_per_request: 20,
      accept_rate_pct: 80,
    });
    expect(result.driver).toBe("context_driven");
  });

  it("classifies volume_driven for many requests moderate cache", () => {
    const result = classifySpendDriver({
      flags: ["discussion_heavy"],
      cache_token_pct: 75,
      avg_cache_read: 250_000,
      total_requests: 250,
      premium_spend_pct: 50,
      lines_per_request: 5,
      accept_rate_pct: 70,
    });
    expect(result.driver).toBe("volume_driven");
  });
});

describe("buildRecommendations", () => {
  it("includes context reset advice for context_bloat", () => {
    const recs = buildRecommendations(["context_bloat"], "context_driven");
    expect(recs.some((r) => r.includes("new agent chat"))).toBe(true);
  });
});

describe("helpers", () => {
  it("totalTokens sums all token fields", () => {
    const row = event(0, 100, 1);
    expect(totalTokens(row)).toBe(100 + 1000 + 500 + 100);
  });

  it("percentile returns correct p90", () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
  });
});
