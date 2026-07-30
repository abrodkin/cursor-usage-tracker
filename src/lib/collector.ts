import { getCursorClient } from "./cursor-client";
import type { FilteredUsageEvent, ConversationInsightsData } from "./types";
import {
  upsertMembers,
  upsertDailyUsage,
  upsertSpending,
  upsertDailySpend,
  upsertBillingGroups,
  upsertUsageEvents,
  getUsageEventsLastTimestamp,
  upsertAnalyticsDAU,
  upsertAnalyticsModelUsage,
  upsertAnalyticsAgentEdits,
  upsertAnalyticsTabs,
  upsertAnalyticsMCP,
  upsertAnalyticsFileExtensions,
  upsertAnalyticsClientVersions,
  upsertAnalyticsCommands,
  upsertAnalyticsPlans,
  upsertAnalyticsUserMCP,
  upsertAnalyticsUserCommands,
  upsertConversationInsights,
  upsertAnalyticsUserFileExtensions,
  upsertAnalyticsUserAgentEdits,
  upsertAnalyticsUserAskMode,
  getHighSpendEmails,
  upsertAICodeCommits,
  logCollection,
  setMetadata,
} from "./data";

export interface CollectionResult {
  members: number;
  dailyUsage: number;
  spending: number;
  dailySpend: number;
  groups: number;
  usageEvents: number;
  analytics: number;
  errors: string[];
}

export async function collectAll(): Promise<CollectionResult> {
  const client = getCursorClient();
  const result: CollectionResult = {
    members: 0,
    dailyUsage: 0,
    spending: 0,
    dailySpend: 0,
    groups: 0,
    usageEvents: 0,
    analytics: 0,
    errors: [],
  };

  console.log("[collect] Fetching team members...");
  await collectMembers(client, result);

  console.log("[collect] Fetching spending data...");
  const cycleStart = await collectSpending(client, result);

  console.log("[collect] Fetching daily usage data...");
  await collectDailyUsage(client, result, cycleStart);

  console.log("[collect] Fetching billing groups + daily spend...");
  await collectGroups(client, result);

  console.log("[collect] Fetching usage events...");
  await collectUsageEvents(client, result, cycleStart);

  console.log("[collect] Fetching analytics data...");
  await collectAnalytics(client, result);

  return result;
}

async function collectMembers(
  client: ReturnType<typeof getCursorClient>,
  result: CollectionResult,
): Promise<void> {
  try {
    const members = await client.getTeamMembers();
    upsertMembers(members);
    result.members = members.length;
    console.log(`[collect] Members: ${members.length}`);
    logCollection("members", members.length);
  } catch (error) {
    const msg = `Failed to collect members: ${error instanceof Error ? error.message : String(error)}`;
    result.errors.push(msg);
    console.error(`[collect] ${msg}`);
    logCollection("members", 0, msg);
  }
}

async function collectDailyUsage(
  client: ReturnType<typeof getCursorClient>,
  result: CollectionResult,
  cycleStart?: string,
): Promise<void> {
  try {
    const startDate = cycleStart ? new Date(cycleStart).getTime() : undefined;
    const usage = await client.getDailyUsage({ pageSize: 100, startDate });
    upsertDailyUsage(usage);
    result.dailyUsage = usage.length;
    console.log(`[collect] Daily usage entries: ${usage.length}`);
    logCollection("daily_usage", usage.length);
  } catch (error) {
    const msg = `Failed to collect daily usage: ${error instanceof Error ? error.message : String(error)}`;
    result.errors.push(msg);
    console.error(`[collect] ${msg}`);
    logCollection("daily_usage", 0, msg);
  }
}

async function collectSpending(
  client: ReturnType<typeof getCursorClient>,
  result: CollectionResult,
): Promise<string | undefined> {
  try {
    const { members, cycleStart, limitedUsersCount } = await client.getSpending();
    upsertSpending(members, cycleStart);
    result.spending = members.length;

    setMetadata("limited_users_count", String(limitedUsersCount));
    if (limitedUsersCount > 0) {
      console.log(
        `[collect] WARNING: ${limitedUsersCount} users are limited (unable to make requests)`,
      );
    }

    console.log(
      `[collect] Spending: ${members.length} members (cycle: ${cycleStart}, limited: ${limitedUsersCount})`,
    );
    logCollection("spending", members.length);
    return cycleStart;
  } catch (error) {
    const msg = `Failed to collect spending: ${error instanceof Error ? error.message : String(error)}`;
    result.errors.push(msg);
    console.error(`[collect] ${msg}`);
    logCollection("spending", 0, msg);
    return undefined;
  }
}

async function collectGroups(
  client: ReturnType<typeof getCursorClient>,
  result: CollectionResult,
): Promise<void> {
  try {
    const data = await client.getBillingGroups();
    const allGroups = [...data.groups, data.unassignedGroup];

    if (data.billingCycle) {
      const cs = data.billingCycle.cycleStart.split("T")[0] ?? "";
      const ce = data.billingCycle.cycleEnd.split("T")[0] ?? "";
      setMetadata("cycle_start", cs);
      setMetadata("cycle_end", ce);
    }

    const cycleStart =
      data.billingCycle?.cycleStart.split("T")[0] ?? new Date().toISOString().slice(0, 10);
    let totalSpendEntries = 0;

    for (const group of allGroups) {
      upsertDailySpend(group.currentMembers, cycleStart);
      totalSpendEntries += group.currentMembers.reduce((s, m) => s + m.dailySpend.length, 0);
    }

    upsertBillingGroups(
      allGroups.map((g) => ({
        id: g.id,
        name: g.name,
        memberCount: g.memberCount,
        spendCents: g.spendCents,
        members: g.currentMembers.map((m) => ({ email: m.email, joinedAt: m.joinedAt })),
      })),
    );

    result.dailySpend = totalSpendEntries;
    result.groups = allGroups.length;
    console.log(`[collect] Groups: ${allGroups.length}, Daily spend entries: ${totalSpendEntries}`);
    logCollection("groups", allGroups.length);
    logCollection("daily_spend", totalSpendEntries);
  } catch (error) {
    const msg = `Failed to collect groups: ${error instanceof Error ? error.message : String(error)}`;
    result.errors.push(msg);
    console.error(`[collect] ${msg}`);
    logCollection("groups", 0, msg);
  }
}

async function collectUsageEvents(
  client: ReturnType<typeof getCursorClient>,
  result: CollectionResult,
  cycleStart?: string,
): Promise<void> {
  try {
    const lastTs = getUsageEventsLastTimestamp();
    const fallbackMs = cycleStart
      ? new Date(cycleStart).getTime()
      : Date.now() - 24 * 60 * 60 * 1000;
    const startDate = lastTs ? Number(lastTs) : fallbackMs;

    let page = 1;
    let totalCollected = 0;
    const allEvents: FilteredUsageEvent[] = [];

    while (true) {
      const data = await client.getFilteredUsageEvents({
        startDate,
        page,
        pageSize: 500,
      });

      allEvents.push(...data.usageEvents);
      totalCollected += data.usageEvents.length;
      console.log(
        `[collect] Usage events page ${page}/${data.pagination.numPages} (${totalCollected} events)`,
      );

      if (!data.pagination.hasNextPage) break;
      page++;
    }

    if (allEvents.length > 0) {
      upsertUsageEvents(allEvents);
    }

    result.usageEvents = totalCollected;
    console.log(`[collect] Usage events: ${totalCollected}`);
    logCollection("usage_events", totalCollected);
  } catch (error) {
    const msg = `Failed to collect usage events: ${error instanceof Error ? error.message : String(error)}`;
    result.errors.push(msg);
    console.error(`[collect] ${msg}`);
    logCollection("usage_events", 0, msg);
  }
}

async function collectAnalytics(
  client: ReturnType<typeof getCursorClient>,
  result: CollectionResult,
): Promise<void> {
  let totalRecords = 0;
  const opts = { startDate: "30d", endDate: "today" };

  const tasks: Array<{ name: string; fn: () => Promise<number> }> = [
    {
      name: "dau",
      fn: async () => {
        const data = await client.getAnalyticsDAU(opts);
        upsertAnalyticsDAU(data.data);
        return data.data.length;
      },
    },
    {
      name: "model-usage",
      fn: async () => {
        const data = await client.getAnalyticsModelUsage(opts);
        upsertAnalyticsModelUsage(data.data);
        return data.data.length;
      },
    },
    {
      name: "agent-edits",
      fn: async () => {
        const data = await client.getAnalyticsAgentEdits(opts);
        upsertAnalyticsAgentEdits(data.data);
        return data.data.length;
      },
    },
    {
      name: "tabs",
      fn: async () => {
        const data = await client.getAnalyticsTabs(opts);
        upsertAnalyticsTabs(data.data);
        return data.data.length;
      },
    },
    {
      name: "mcp",
      fn: async () => {
        const data = await client.getAnalyticsMCP(opts);
        upsertAnalyticsMCP(data.data);
        return data.data.length;
      },
    },
    {
      name: "file-extensions",
      fn: async () => {
        const data = await client.getAnalyticsFileExtensions(opts);
        upsertAnalyticsFileExtensions(data.data);
        return data.data.length;
      },
    },
    {
      name: "client-versions",
      fn: async () => {
        const data = await client.getAnalyticsClientVersions(opts);
        upsertAnalyticsClientVersions(data.data);
        return data.data.length;
      },
    },
    {
      name: "commands",
      fn: async () => {
        const data = await client.getAnalyticsCommands(opts);
        upsertAnalyticsCommands(data.data);
        return data.data.length;
      },
    },
    {
      name: "plans",
      fn: async () => {
        const data = await client.getAnalyticsPlans(opts);
        upsertAnalyticsPlans(data.data);
        return data.data.length;
      },
    },
    {
      name: "user-mcp",
      fn: async () => {
        let page = 1;
        let total = 0;
        while (true) {
          const data = await client.getAnalyticsMCPByUser({ ...opts, page, pageSize: 500 });
          const entries: Array<{
            date: string;
            email: string;
            tool_name: string;
            server_name: string;
            usage: number;
          }> = [];
          for (const [email, items] of Object.entries(data.data)) {
            for (const item of items) {
              entries.push({
                date: item.event_date,
                email,
                tool_name: item.tool_name,
                server_name: item.mcp_server_name,
                usage: item.usage,
              });
            }
          }
          if (entries.length > 0) upsertAnalyticsUserMCP(entries);
          total += entries.length;
          if (!data.pagination.hasNextPage) break;
          page++;
        }
        return total;
      },
    },
    {
      name: "user-commands",
      fn: async () => {
        let page = 1;
        let total = 0;
        while (true) {
          const data = await client.getAnalyticsCommandsByUser({ ...opts, page, pageSize: 500 });
          const entries: Array<{
            date: string;
            email: string;
            command_name: string;
            usage: number;
          }> = [];
          for (const [email, items] of Object.entries(data.data)) {
            for (const item of items) {
              entries.push({
                date: item.event_date,
                email,
                command_name: item.command_name,
                usage: item.usage,
              });
            }
          }
          if (entries.length > 0) upsertAnalyticsUserCommands(entries);
          total += entries.length;
          if (!data.pagination.hasNextPage) break;
          page++;
        }
        return total;
      },
    },
    {
      name: "user-file-extensions",
      fn: async () => {
        const highSpend = getHighSpendEmails(7000);
        let total = 0;
        const collectForUsers = async (users?: string[]) => {
          let page = 1;
          const snapshotDate = new Date().toISOString().slice(0, 10);
          while (true) {
            const data = await client.getAnalyticsFileExtensionsByUser({
              ...opts,
              page,
              pageSize: 500,
              users,
            });
            const entries: Array<{
              date: string;
              email: string;
              file_extension: string;
              total_files: number;
              total_lines_suggested: number;
              total_lines_accepted: number;
              total_lines_rejected: number;
              total_accepts: number;
              total_rejects: number;
            }> = [];
            for (const [email, items] of Object.entries(data.data)) {
              for (const item of items) {
                entries.push({
                  date: item.event_date ?? snapshotDate,
                  email,
                  file_extension: item.file_extension,
                  total_files: item.total_files,
                  total_lines_suggested: item.total_lines_suggested,
                  total_lines_accepted: item.total_lines_accepted,
                  total_lines_rejected: item.total_lines_rejected,
                  total_accepts: item.total_accepts,
                  total_rejects: item.total_rejects,
                });
              }
            }
            if (entries.length > 0) upsertAnalyticsUserFileExtensions(entries);
            total += entries.length;
            if (!data.pagination.hasNextPage) break;
            page++;
          }
        };
        if (highSpend.length > 0) {
          for (const email of highSpend) await collectForUsers([email]);
        } else {
          await collectForUsers();
        }
        return total;
      },
    },
    {
      name: "user-agent-edits",
      fn: async () => {
        const highSpend = getHighSpendEmails(7000);
        let total = 0;
        const collectForUsers = async (users?: string[]) => {
          let page = 1;
          while (true) {
            const data = await client.getAnalyticsAgentEditsByUser({
              ...opts,
              page,
              pageSize: 500,
              users,
            });
            const entries: Array<{
              date: string;
              email: string;
              accepted_diffs: number;
              rejected_diffs: number;
              lines_accepted: number;
              lines_suggested: number;
            }> = [];
            for (const [email, items] of Object.entries(data.data)) {
              for (const item of items) {
                entries.push({
                  date: item.event_date,
                  email,
                  accepted_diffs: item.total_accepted_diffs,
                  rejected_diffs: item.total_rejected_diffs,
                  lines_accepted: item.total_lines_accepted,
                  lines_suggested: item.total_lines_suggested,
                });
              }
            }
            if (entries.length > 0) upsertAnalyticsUserAgentEdits(entries);
            total += entries.length;
            if (!data.pagination.hasNextPage) break;
            page++;
          }
        };
        if (highSpend.length > 0) {
          for (const email of highSpend) await collectForUsers([email]);
        } else {
          await collectForUsers();
        }
        return total;
      },
    },
    {
      name: "user-ask-mode",
      fn: async () => {
        const highSpend = getHighSpendEmails(7000);
        let total = 0;
        const collectForUsers = async (users?: string[]) => {
          let page = 1;
          while (true) {
            const data = await client.getAnalyticsAskModeByUser({
              ...opts,
              page,
              pageSize: 500,
              users,
            });
            const entries: Array<{ date: string; email: string; usage: number }> = [];
            for (const [email, items] of Object.entries(data.data)) {
              for (const item of items) {
                entries.push({ date: item.event_date, email, usage: item.usage });
              }
            }
            if (entries.length > 0) upsertAnalyticsUserAskMode(entries);
            total += entries.length;
            if (!data.pagination.hasNextPage) break;
            page++;
          }
        };
        if (highSpend.length > 0) {
          for (const email of highSpend) await collectForUsers([email]);
        } else {
          await collectForUsers();
        }
        return total;
      },
    },
    {
      name: "conversation-insights",
      fn: async () => {
        const highSpend = getHighSpendEmails(7000);
        const targets = highSpend.length > 0 ? highSpend : [];
        if (targets.length === 0) return 0;
        const periodStart =
          new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) ?? "";
        const periodEnd = new Date().toISOString().slice(0, 10) ?? "";
        let total = 0;
        for (const email of targets) {
          const data = await client.getConversationInsights({
            ...opts,
            users: [email],
          });
          if (!data) continue;
          const entries = flattenConversationInsights(data.data);
          if (entries.length > 0) {
            upsertConversationInsights(email, periodStart, periodEnd, entries);
            total += entries.length;
          }
        }
        return total;
      },
    },
  ];

  // AI Code Tracking (separate from analytics — different API, paginated)
  tasks.push({
    name: "ai-code-commits",
    fn: async () => {
      let page = 1;
      let total = 0;
      const allCommits: import("./types").AICodeCommit[] = [];
      while (true) {
        const data = await client.getAICodeCommits({ ...opts, page, pageSize: 500 });
        allCommits.push(...data.items);
        total += data.items.length;
        if (total >= data.totalCount || data.items.length < 500) break;
        page++;
      }
      if (allCommits.length > 0) upsertAICodeCommits(allCommits);
      return total;
    },
  });

  for (const task of tasks) {
    try {
      const count = await task.fn();
      totalRecords += count;
      console.log(`[collect] Analytics ${task.name}: ${count} entries`);
      logCollection(`analytics_${task.name}`, count);
    } catch (error) {
      const msg = `Failed to collect analytics ${task.name}: ${error instanceof Error ? error.message : String(error)}`;
      result.errors.push(msg);
      console.error(`[collect] ${msg}`);
      logCollection(`analytics_${task.name}`, 0, msg);
    }
  }

  result.analytics = totalRecords;
  console.log(`[collect] Analytics total: ${totalRecords} entries`);
}

function flattenConversationInsights(
  data: ConversationInsightsData,
): Array<{ dimension: string; key_value: string; count: number }> {
  const out: Array<{ dimension: string; key_value: string; count: number }> = [];
  const addSlice = (
    dimension: string,
    items: Array<Record<string, string | number | undefined>> | undefined,
    keyField: string,
  ) => {
    if (!items) return;
    for (const item of items) {
      const key = item[keyField];
      const count = item.count;
      if (typeof key === "string" && typeof count === "number" && count > 0) {
        out.push({ dimension, key_value: key, count });
      }
    }
  };
  addSlice("intents", data.intents?.distribution, "intent");
  addSlice("complexity", data.complexity?.distribution, "complexity");
  addSlice("categories", data.categories?.distribution, "category");
  addSlice("guidanceLevels", data.guidanceLevels?.distribution, "guidanceLevel");
  addSlice("workTypes", data.workTypes?.distribution, "workType");
  return out;
}
