import {
  getUserUsageEventRows,
  getUserConversationInsights,
  getUserFileExtensionsSummary,
  getUserAskModeTotal,
  getTeamMedianCostPerRequest,
  getUserMaxCppLinesPerDay,
  getUserActivitySummary,
  getSpendAnalysisCohort,
} from "./data";

export type UsagePatternFlag =
  | "context_bloat"
  | "session_marathon"
  | "discussion_heavy"
  | "md_churn"
  | "cpp_velocity"
  | "low_yield_churn"
  | "productive_burst"
  | "premium_model_heavy"
  | "no_ask_mode";

export type SpendDriver =
  | "context_driven"
  | "volume_driven"
  | "premium_model_driven"
  | "productive_high_volume"
  | "mixed";

export interface UsageEventRow {
  timestamp: string;
  model: string;
  cost_cents: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
}

export interface UsageSession {
  startTs: number;
  endTs: number;
  eventCount: number;
  spendCents: number;
  firstCacheRead: number;
  lastCacheRead: number;
  durationMinutes: number;
}

export interface DailyContextPoint {
  date: string;
  avg_cache_read: number;
  event_count: number;
  spend_cents: number;
}

export interface IntentMix {
  ask_pct: number;
  write_code_pct: number;
  plan_pct: number;
  total: number;
}

export interface UsageAnalysisResult {
  email: string;
  days: number;
  spendDriver: SpendDriver;
  spendDriverExplanation: string;
  flags: UsagePatternFlag[];
  flagDescriptions: Record<UsagePatternFlag, string>;
  recommendations: string[];
  context: {
    avg_cache_read: number;
    p90_cache_read: number;
    cache_token_pct: number;
    avg_cost_per_request: number;
    team_median_cost_per_request: number;
    total_requests: number;
    total_spend_cents: number;
    dailyContext: DailyContextPoint[];
    sessions: UsageSession[];
    outlier_event_count: number;
  };
  workType: {
    intents: IntentMix | null;
    topFileExtensions: Array<{
      file_extension: string;
      total_lines_accepted: number;
      share_pct: number;
    }>;
    ask_mode_usage: number;
    md_accept_ratio: number;
    cpp_lines_accepted: number;
    max_cpp_lines_per_day: number;
  };
  activity: {
    agent_requests: number;
    active_days: number;
    lines_added: number;
    lines_per_request: number;
    accept_rate_pct: number | null;
    reqs_per_active_day: number;
  };
}

const FLAG_DESCRIPTIONS: Record<UsagePatternFlag, string> = {
  context_bloat:
    "Most tokens are cache reads from long sessions — each follow-up re-sends large context.",
  session_marathon: "One or more agent sessions ran 15+ turns or 2+ hours with growing context.",
  discussion_heavy:
    "High Ask intent or many agent turns with little code output — Q&A may be running through Agent.",
  md_churn:
    "Markdown files dominate accepted lines with little product code — possible spec/doc drafting loops.",
  cpp_velocity:
    "Very high C/C++ line volume in a short period — review for bulk codegen in product code.",
  low_yield_churn:
    "Many agent requests with low accept rate and few lines per request — retry/reject loops.",
  productive_burst:
    "High accept rate and strong code output — legitimate delivery; focus on session resets.",
  premium_model_heavy:
    "Majority of spend on Opus/thinking variants — verify Composer suffices for routine tasks.",
  no_ask_mode:
    "No Ask mode usage detected — informational questions may be billed as Agent requests.",
};

const SESSION_GAP_MS = 45 * 60 * 1000;

export function totalTokens(row: UsageEventRow): number {
  return row.input_tokens + row.output_tokens + row.cache_read_tokens + row.cache_write_tokens;
}

export function clusterSessions(events: UsageEventRow[]): UsageSession[] {
  if (events.length === 0) return [];
  const sorted = [...events].sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
  const sessions: UsageSession[] = [];
  const first = sorted[0];
  if (!first) return [];
  let start = first;
  let end = start;
  let spend = start.cost_cents;
  let count = 1;
  let firstCache = start.cache_read_tokens;
  let lastCache = start.cache_read_tokens;

  const flush = () => {
    const startTs = Number(start.timestamp);
    const endTs = Number(end.timestamp);
    sessions.push({
      startTs,
      endTs,
      eventCount: count,
      spendCents: spend,
      firstCacheRead: firstCache,
      lastCacheRead: lastCache,
      durationMinutes: Math.max(1, Math.round((endTs - startTs) / 60_000)),
    });
  };

  for (let i = 1; i < sorted.length; i++) {
    const e = sorted[i];
    if (!e) continue;
    const ts = Number(e.timestamp);
    const prevTs = Number(end.timestamp);
    if (ts - prevTs > SESSION_GAP_MS) {
      flush();
      start = e;
      spend = e.cost_cents;
      count = 1;
      firstCache = e.cache_read_tokens;
      lastCache = e.cache_read_tokens;
    } else {
      spend += e.cost_cents;
      count++;
      lastCache = e.cache_read_tokens;
    }
    end = e;
  }
  flush();
  return sessions;
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)] ?? 0;
}

export function detectPatternFlags(input: {
  cache_token_pct: number;
  avg_cache_read: number;
  sessions: UsageSession[];
  intentMix: IntentMix | null;
  agent_requests: number;
  active_days: number;
  lines_per_request: number;
  accept_rate_pct: number | null;
  md_accept_ratio: number;
  cpp_share_pct: number;
  max_cpp_lines_per_day: number;
  premium_spend_pct: number;
  ask_mode_usage: number;
  outlier_event_count: number;
}): UsagePatternFlag[] {
  const flags: UsagePatternFlag[] = [];
  const reqsPerDay =
    input.active_days > 0 ? input.agent_requests / input.active_days : input.agent_requests;

  if (input.cache_token_pct >= 85 && input.avg_cache_read >= 500_000) {
    flags.push("context_bloat");
  }
  if (
    input.sessions.some(
      (s) => s.eventCount >= 15 || (s.durationMinutes >= 120 && s.lastCacheRead > s.firstCacheRead),
    )
  ) {
    flags.push("session_marathon");
  }
  if (
    (input.intentMix && input.intentMix.ask_pct >= 40) ||
    (reqsPerDay >= 30 && input.lines_per_request <= 10)
  ) {
    flags.push("discussion_heavy");
  }
  if (input.md_accept_ratio >= 30 && input.cpp_share_pct < 10) {
    flags.push("md_churn");
  }
  if (input.max_cpp_lines_per_day >= 1500) flags.push("cpp_velocity");
  if (
    input.agent_requests >= 50 &&
    input.accept_rate_pct !== null &&
    input.accept_rate_pct < 50 &&
    input.lines_per_request < 15
  ) {
    flags.push("low_yield_churn");
  }
  if (
    input.accept_rate_pct !== null &&
    input.accept_rate_pct >= 90 &&
    input.lines_per_request >= 50
  ) {
    flags.push("productive_burst");
  }
  if (input.premium_spend_pct >= 60) flags.push("premium_model_heavy");
  if (input.ask_mode_usage === 0 && input.agent_requests >= 20) flags.push("no_ask_mode");
  return flags;
}

export function classifySpendDriver(input: {
  flags: UsagePatternFlag[];
  cache_token_pct: number;
  avg_cache_read: number;
  total_requests: number;
  premium_spend_pct: number;
  lines_per_request: number;
  accept_rate_pct: number | null;
}): { driver: SpendDriver; explanation: string } {
  if (input.flags.includes("productive_burst") && input.lines_per_request >= 30) {
    return {
      driver: "productive_high_volume",
      explanation:
        "Spend reflects heavy but high-yield agent usage — large accepted output per session. Context discipline will stretch budget further.",
    };
  }
  if (input.cache_token_pct >= 85 && input.avg_cache_read >= 800_000) {
    return {
      driver: "context_driven",
      explanation:
        "Cost is driven mainly by large context re-sent on each request (cache reads), not request count alone.",
    };
  }
  if (input.total_requests >= 100 && input.avg_cache_read < 400_000) {
    return {
      driver: "volume_driven",
      explanation:
        "Cost is driven by high request volume with moderate per-request context — many agent turns add up.",
    };
  }
  if (input.premium_spend_pct >= 60) {
    return {
      driver: "premium_model_driven",
      explanation:
        "Most spend is on Opus/thinking models. With Composer available, routine tasks may not need this tier.",
    };
  }
  return {
    driver: "mixed",
    explanation: "Spend reflects a combination of context size, request volume, and model choice.",
  };
}

export function buildRecommendations(flags: UsagePatternFlag[], driver: SpendDriver): string[] {
  const recs: string[] = [];
  if (flags.includes("context_bloat") || flags.includes("session_marathon")) {
    recs.push(
      "Start a new agent chat when switching tasks — stale context is re-billed every turn.",
    );
    recs.push("Use @file / @folder instead of broad codebase context; keep .cursorignore current.");
  }
  if (flags.includes("discussion_heavy") || flags.includes("no_ask_mode")) {
    recs.push(
      "Use Ask mode for questions and exploration; switch to Agent only when editing files.",
    );
  }
  if (flags.includes("md_churn")) {
    recs.push(
      "Avoid long planning loops in markdown — timebox specs and move implementation to product code.",
    );
  }
  if (flags.includes("cpp_velocity")) {
    recs.push(
      "Review bulk C/C++ generation in short windows — scaffold in smaller chunks and validate incrementally.",
    );
  }
  if (flags.includes("premium_model_heavy") && driver !== "productive_high_volume") {
    recs.push(
      "Default to Composer 2.5; reserve Opus 4.8 for hard debugging and multi-file refactors.",
    );
  }
  if (flags.includes("low_yield_churn")) {
    recs.push(
      "Narrow each agent prompt to one objective; reset the session if stuck after a few retries.",
    );
  }
  if (flags.includes("productive_burst")) {
    recs.push(
      "Productive usage pattern — keep current workflow but reset sessions after large merges.",
    );
  }
  if (recs.length === 0) {
    recs.push("Monitor spend weekly in the Cursor dashboard; match model tier to task complexity.");
  }
  return [...new Set(recs)].slice(0, 5);
}

function parseIntentMix(
  insights: Array<{ dimension: string; key_value: string; count: number }>,
): IntentMix | null {
  const intents = insights.filter((i) => i.dimension === "intents");
  if (intents.length === 0) return null;
  const total = intents.reduce((s, i) => s + i.count, 0);
  if (total === 0) return null;
  const pct = (key: string) => {
    const row = intents.find((i) => i.key_value.toLowerCase() === key.toLowerCase());
    return row ? Math.round((row.count / total) * 1000) / 10 : 0;
  };
  return {
    ask_pct: pct("Ask"),
    write_code_pct: pct("Write Code"),
    plan_pct: pct("Plan"),
    total,
  };
}

function isPremiumModel(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes("opus") || m.includes("thinking") || m.includes("gpt-5");
}

export function analyzeUserUsage(
  email: string,
  days: number = 30,
  billingCycleStart?: string | null,
  activity?: {
    agent_requests: number;
    active_days: number;
    lines_added: number;
    total_applies: number;
    total_accepts: number;
  },
): UsageAnalysisResult {
  const events = getUserUsageEventRows(email, days, billingCycleStart);
  const teamMedianCpr = getTeamMedianCostPerRequest(days);

  let totalSpend = 0;
  let totalCache = 0;
  let totalTok = 0;
  let premiumSpend = 0;
  const cacheReads: number[] = [];
  const costs: number[] = [];
  const dailyMap = new Map<string, { cache: number; n: number; spend: number }>();

  for (const e of events) {
    totalSpend += e.cost_cents;
    totalCache += e.cache_read_tokens;
    const tok = totalTokens(e);
    totalTok += tok;
    cacheReads.push(e.cache_read_tokens);
    costs.push(e.cost_cents);
    if (isPremiumModel(e.model)) premiumSpend += e.cost_cents;
    const date = new Date(Number(e.timestamp)).toISOString().slice(0, 10);
    const d = dailyMap.get(date) ?? { cache: 0, n: 0, spend: 0 };
    d.cache += e.cache_read_tokens;
    d.n++;
    d.spend += e.cost_cents;
    dailyMap.set(date, d);
  }

  const medianCost = percentile(costs, 50);
  const outlierCount = events.filter(
    (e) => e.cache_read_tokens > 2_000_000 || e.cost_cents > medianCost * 3,
  ).length;

  const sessions = clusterSessions(events);
  const fileExts = getUserFileExtensionsSummary(email, days);
  const totalLinesAccepted = fileExts.reduce((s, f) => s + f.total_lines_accepted, 0);
  const mdLines = fileExts
    .filter((f) => f.file_extension === "md")
    .reduce((s, f) => s + f.total_lines_accepted, 0);
  const cppLines = fileExts
    .filter((f) => ["cpp", "cc", "c", "h", "hpp"].includes(f.file_extension))
    .reduce((s, f) => s + f.total_lines_accepted, 0);

  const insights = getUserConversationInsights(email);
  const intentMix = parseIntentMix(insights);
  const askMode = getUserAskModeTotal(email, days);

  const act = activity ?? getUserActivitySummary(email, days);
  const agentReqs = act.agent_requests;
  const activeDays = act.active_days;
  const linesAdded = act.lines_added;
  const applies = act.total_applies;
  const accepts = act.total_accepts;
  const acceptRate = applies > 0 ? Math.round((accepts / applies) * 1000) / 10 : null;
  const linesPerReq = agentReqs > 0 ? Math.round(linesAdded / agentReqs) : 0;
  const mdAcceptRatio =
    totalLinesAccepted > 0 ? Math.round((mdLines / totalLinesAccepted) * 1000) / 10 : 0;
  const premiumSpendPct = totalSpend > 0 ? Math.round((premiumSpend / totalSpend) * 1000) / 10 : 0;

  const cppSharePct =
    totalLinesAccepted > 0 ? Math.round((cppLines / totalLinesAccepted) * 1000) / 10 : 0;
  const maxCppPerDay = getUserMaxCppLinesPerDay(email, days);

  const flags = detectPatternFlags({
    cache_token_pct: totalTok > 0 ? Math.round((totalCache / totalTok) * 1000) / 10 : 0,
    avg_cache_read:
      events.length > 0 ? Math.round(cacheReads.reduce((a, b) => a + b, 0) / events.length) : 0,
    sessions,
    intentMix,
    agent_requests: agentReqs,
    active_days: activeDays,
    lines_per_request: linesPerReq,
    accept_rate_pct: acceptRate,
    md_accept_ratio: mdAcceptRatio,
    cpp_share_pct: cppSharePct,
    max_cpp_lines_per_day: maxCppPerDay,
    premium_spend_pct: premiumSpendPct,
    ask_mode_usage: askMode,
    outlier_event_count: outlierCount,
  });

  const { driver, explanation } = classifySpendDriver({
    flags,
    cache_token_pct: totalTok > 0 ? (totalCache / totalTok) * 100 : 0,
    avg_cache_read: events.length > 0 ? cacheReads.reduce((a, b) => a + b, 0) / events.length : 0,
    total_requests: events.length,
    premium_spend_pct: premiumSpendPct,
    lines_per_request: linesPerReq,
    accept_rate_pct: acceptRate,
  });

  return {
    email,
    days,
    spendDriver: driver,
    spendDriverExplanation: explanation,
    flags,
    flagDescriptions: FLAG_DESCRIPTIONS,
    recommendations: buildRecommendations(flags, driver),
    context: {
      avg_cache_read:
        events.length > 0 ? Math.round(cacheReads.reduce((a, b) => a + b, 0) / events.length) : 0,
      p90_cache_read: Math.round(percentile(cacheReads, 90)),
      cache_token_pct: totalTok > 0 ? Math.round((totalCache / totalTok) * 1000) / 10 : 0,
      avg_cost_per_request:
        events.length > 0 ? Math.round((totalSpend / events.length / 100) * 100) / 100 : 0,
      team_median_cost_per_request: Math.round((teamMedianCpr / 100) * 100) / 100,
      total_requests: events.length,
      total_spend_cents: Math.round(totalSpend),
      dailyContext: [...dailyMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, d]) => ({
          date,
          avg_cache_read: d.n > 0 ? Math.round(d.cache / d.n) : 0,
          event_count: d.n,
          spend_cents: Math.round(d.spend),
        })),
      sessions: sessions.slice(-10),
      outlier_event_count: outlierCount,
    },
    workType: {
      intents: intentMix,
      topFileExtensions: fileExts.slice(0, 8).map((f) => ({
        file_extension: f.file_extension,
        total_lines_accepted: f.total_lines_accepted,
        share_pct:
          totalLinesAccepted > 0
            ? Math.round((f.total_lines_accepted / totalLinesAccepted) * 1000) / 10
            : 0,
      })),
      ask_mode_usage: askMode,
      md_accept_ratio: mdAcceptRatio,
      cpp_lines_accepted: cppLines,
      max_cpp_lines_per_day: maxCppPerDay,
    },
    activity: {
      agent_requests: agentReqs,
      active_days: activeDays,
      lines_added: linesAdded,
      lines_per_request: linesPerReq,
      accept_rate_pct: acceptRate,
      reqs_per_active_day:
        activeDays > 0 ? Math.round((agentReqs / activeDays) * 10) / 10 : agentReqs,
    },
  };
}

export function getSpendAnalysisReport(thresholdCents: number = 7000, days: number = 30) {
  const cohort = getSpendAnalysisCohort(thresholdCents);
  return cohort.map((member) => {
    const analysis = analyzeUserUsage(member.email, days);
    return {
      email: member.email,
      name: member.name,
      spend_usd: Math.round(member.spend_cents) / 100,
      monthly_limit: member.monthly_limit_dollars,
      spendDriver: analysis.spendDriver,
      spendDriverExplanation: analysis.spendDriverExplanation,
      topFlags: analysis.flags.slice(0, 3),
      p90_cache_read: analysis.context.p90_cache_read,
      avg_cost_per_request: analysis.context.avg_cost_per_request,
      total_requests: analysis.context.total_requests,
    };
  });
}
