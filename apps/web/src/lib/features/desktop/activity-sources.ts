import { botList } from "#lib/features/bots/bot-list.svelte.ts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import type { ActivitySources } from "./activity-notch.ts";
import type { GatewayCapabilities } from "./gateway-capabilities.svelte.ts";

export function activitySources(
  overview: OverviewState,
  settings: SettingsState,
  gateway: GatewayCapabilities,
): ActivitySources | undefined {
  if (
    overview.connection !== "live" ||
    !overview.resyncs ||
    gateway.state === "unavailable" ||
    gateway.incompatible ||
    !settings.loaded
  )
    return undefined;
  const threads = settings.moduleEnabled("threads") && gateway.supportsMethod("ListThreads");

  const bots =
    settings.moduleEnabled("bots") && gateway.supportsMethod("ListBots") && botList.synchronized && !botList.error;

  return {
    threads: threads ? overview.threads : undefined,
    bots: bots ? botList.list : [],
    computers: overview.computers,
    staleBotHomes: new Set(
      bots ? [...botList.unavailableComputers, ...botList.refreshingComputers].map((home) => home.nodeId) : [],
    ),
    botExecuting: (id) => botList.executing(id),
    now: Date.now(),
  };
}
