import { untrack } from "svelte";
import { page } from "$app/state";
import { isEntityId, splitId } from "@canopy/domain/computers";
import type { JsonObject } from "@canopy/domain/json";
import type { PluginActivitySubscription } from "@canopy/domain/plugin-package";
import { useOverview, type OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { watchWorkActivity, type WorkActivityTarget } from "./work-activity-feed.ts";

const empty: JsonObject = { actors: [], truncated: false };

export interface WorkActivityOrigin {
  profile: string;
  target: WorkActivityTarget;
}

function localId(id: string | undefined): id is string {
  return id !== undefined && isEntityId(id) && !splitId(id.toLowerCase()).node;
}

export function workActivityTarget(
  overview: OverviewState,
  scope: PluginActivitySubscription["scope"] | undefined,
): WorkActivityTarget | undefined {
  if (!scope) return;

  if (scope === "gateway") return { scope };

  const { threadId, botId, projectId, exchangeId } = page.params;
  const thread = localId(threadId) ? overview.threads.get(threadId) : undefined;

  if (threadId && (!localId(threadId) || thread?.nodeId)) return;

  if (scope === "project") {
    const project =
      projectId ??
      thread?.projectId ??
      (page.url.pathname === "/threads/new" ? (page.url.searchParams.get("project") ?? undefined) : undefined);

    const local = localId(project) ? overview.project(project) : undefined;

    return local && !local.nodeId ? { scope, projectId: local.id } : undefined;
  }

  if (localId(threadId)) return { scope, threadId };

  if (!exchangeId && localId(botId)) return { scope, botId };
}

export function useWorkActivity(
  subscription: () => PluginActivitySubscription | undefined,
  enabled: () => boolean,
  origin?: () => WorkActivityOrigin | undefined,
) {
  const overview = useOverview();
  const gateway = useGatewayCapabilities();

  const profile = $derived(
    enabled() &&
      gateway?.verified &&
      gateway.state === "ready" &&
      gateway.supportsMethod("GetPluginActivity") &&
      overview.connection === "live"
      ? gateway.clientPreferencesScope
      : "",
  );

  const target = $derived.by(() => {
    const saved = origin?.();
    const scope = subscription()?.scope;

    if (saved && saved.profile === profile && saved.target.scope === scope) return saved.target;

    return workActivityTarget(overview, scope);
  });

  const key = $derived(profile && target ? JSON.stringify([profile, target, subscription()?.fields]) : "");
  let result = $state.raw<{ key: string; snapshot: JsonObject | null }>();

  $effect(() => {
    const activeKey = key;
    const fields = subscription()?.fields ?? [];
    const location = untrack(() => target);

    if (!location || !activeKey) return;

    const stop = untrack(() =>
      watchWorkActivity(profile, location, fields, (snapshot) => {
        if (key === activeKey) result = { key: activeKey, snapshot };
      }),
    );

    return () => {
      stop();

      if (result?.key === activeKey) result = undefined;
    };
  });

  return {
    capture() {
      const current = key;

      if (!current || result?.key !== current || !result.snapshot) return;

      return () => key === current && result?.key === current && result.snapshot !== null;
    },
    get snapshot(): JsonObject | null | undefined {
      if (!subscription()) return undefined;

      if (!profile) return null;

      if (!key) return empty;

      return result?.key === key ? result.snapshot : null;
    },
  };
}
