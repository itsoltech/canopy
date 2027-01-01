import { goto } from "$app/navigation";
import { page } from "$app/state";
import { Provider } from "@canopy/contracts";
import { applyProviderLimits } from "@canopy/domain/provider-limit-display";
import { sidebarUsageAccounts } from "@canopy/domain/sidebar-usage";
import { usageSummary } from "@canopy/domain/usage-summary";
import { hasEffectiveCost, hasPartialCost, totalTokens } from "@canopy/domain/usage-report";
import type { DeckReply, DeckSnapshot } from "@canopy/ui/stream-deck";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { sharedProxies } from "#lib/features/proxies/proxies.ts";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import { loadUsage } from "#lib/features/usage/api.ts";
import { collectActivity } from "./activity-notch.ts";
import { activitySources } from "./activity-sources.ts";
import type { GatewayCapabilities } from "./gateway-capabilities.svelte.ts";

interface DeckContext {
  overview: OverviewState;
  settings: SettingsState;
  gateway: GatewayCapabilities;
  project: () => string | undefined;
  commands: () => void;
  decisions: () => (() => void) | undefined;
  calendar: () => (() => void) | undefined;
  usage: () => void;
}

type Usage = Pick<DeckSnapshot, "tokens" | "cost">;

const unavailable: Usage = { tokens: null, cost: null };

/** Read today's report only while a usage key is visible. Never block other keys on a remote query. */
function dailyUsage() {
  let cached = unavailable;
  let key = "";
  let refreshAt = 0;
  let request: AbortController | undefined;

  function read(scope: string, now: number): Usage {
    const next = JSON.stringify([scope, Math.floor(now / 86_400_000)]);

    if (key !== next) {
      key = next;
      request?.abort();
      refreshAt = 0;
      cached = unavailable;
    }

    if (refreshAt <= now) {
      refreshAt = now + 60_000;
      const controller = new AbortController();
      request = controller;
      void loadUsage({ days: "1" }, controller.signal)
        .then(({ totals, partial }) => {
          if (controller.signal.aborted) return;
          cached = partial
            ? unavailable
            : {
                tokens: Number(totalTokens(totals)),
                cost: hasEffectiveCost(totals) && !hasPartialCost(totals) ? totals.effectiveCost : null,
              };
        })
        .catch(() => {
          if (!controller.signal.aborted) cached = unavailable;
        });
    }

    return cached;
  }

  return { read, stop: () => request?.abort() };
}

function limits({ overview, settings }: DeckContext, now: number): DeckSnapshot["limits"] {
  const proxies = sharedProxies().data?.proxies ?? [];
  const rows = usageSummary(sidebarUsageAccounts(overview.workers, now), proxies, now);
  const { glance } = applyProviderLimits(rows, settings.providerLimits, now);

  const left = (provider: Provider) =>
    glance.find((item) => item.provider === provider && item.tone !== "extra")?.percentLeft ?? null;

  return {
    claude: left(Provider.CLAUDE),
    codex: left(Provider.CODEX),
    grok: left(Provider.GROK),
    antigravity: left(Provider.ANTIGRAVITY),
  };
}

function show(open: (() => void) | undefined) {
  if (!open) return false;
  open();

  return true;
}

async function navigate(path: string | undefined) {
  if (!path) return false;
  await goto(path);

  return true;
}

export function connectStreamDeck(context: DeckContext) {
  const subscribe = window.canopyDesktop?.onStreamDeck;

  if (!subscribe) return;
  const { overview, settings, gateway } = context;
  const usage = dailyUsage();

  const unsubscribe = subscribe(async (command): Promise<DeckReply> => {
    const source = activitySources(overview, settings, gateway);

    if (!source) return null;

    switch (command) {
      case "new": {
        if (!source.threads || !gateway.supportsMethod("CreateThread")) return false;
        const project = context.project();

        return navigate(project ? `/threads/new?project=${encodeURIComponent(project)}` : "/threads/new");
      }

      case "automations":
        return gateway.confirms("/automations") === true && navigate("/automations");
      case "workers":
        return gateway.supports("/settings/workers") && navigate("/settings/workers");
      case "limits":
        return gateway.supports("/settings/providers") && navigate("/settings/providers#topic-limits");
      case "commands":
        return show(context.commands);
      case "activity":
        return show(context.calendar());
      case "decisions":
        return show(context.decisions());
      case "usage":
        return gateway.supports("/usage") && show(context.usage);
      case "show":
        return false; // Handled in Electron, even when the main window is closed.
    }

    const { activities } = collectActivity(source);

    if (command !== "snapshot" && command !== "metrics") {
      const matches = activities.filter((item) => item.state === command);
      const current = matches.findIndex((item) => item.path === page.url.pathname);

      return navigate((matches[current + 1] ?? matches[0])?.path);
    }

    const activity: DeckSnapshot["activity"] = { working: 0, approval: 0, answer: 0, completed: 0, failed: 0 };

    for (const item of activities) activity[item.state]++;

    return {
      activity,
      workers: overview.workers.length,
      online: overview.workers.filter((worker) => worker.online).length,
      limits: limits(context, source.now),
      ...(command === "metrics" && gateway.supports("/usage")
        ? usage.read(gateway.clientPreferencesScope, source.now)
        : unavailable),
    };
  });

  return () => {
    usage.stop();
    unsubscribe();
  };
}
