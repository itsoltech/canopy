import { untrack } from "svelte";
import { legacyDeviceView } from "@canopy/client-state/device-view";
import { OverviewInvalidation } from "@canopy/domain/shared-query-events";
import { botList } from "#lib/features/bots/bot-list.svelte.ts";
import type { GatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
import { resumeSavedLinks } from "#lib/features/github/link-new-thread.svelte.ts";
import type { ModelCatalogState } from "#lib/features/models/model-catalog.svelte.ts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { pluginInstallations } from "#lib/features/plugins/installation/state.svelte.ts";
import { connectRecentThreadProject } from "#lib/features/projects/recent-thread-project.ts";
import { appearanceState } from "#lib/features/settings/appearance-state.svelte.ts";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import { todayPlan } from "#lib/features/today/plan.svelte.ts";
import { clearRepeatHistory } from "#lib/features/threads/repeat-history.ts";
import { threadCache } from "#lib/features/threads/thread-cache.ts";
import { updateCenter } from "#lib/features/workers/updates.svelte.ts";
import { connectWorkspace } from "#lib/features/workspace/workspace.svelte.ts";
import { forgetWorkspaceRefs } from "#lib/features/worktrees/refs-cache.ts";
import { bffReadKey } from "#lib/shared/bff-reads.ts";
import { queries } from "#lib/shared/queries.svelte.ts";

/** Installed plugins follow the live stream; a reconnect reads the client preferences scope again. */
export function connectPluginInstallations(overview: OverviewState, capabilities: GatewayCapabilities): void {
  $effect(() => {
    void overview.resyncs;
    const connected = overview.connection === "live" && capabilities.state === "ready";
    const previousScope = capabilities.clientPreferencesScope;

    if (!connected || !previousScope) return;
    let cancelled = false;
    let disconnect: (() => void) | undefined;

    // Desktop can replace the BFF target on the same origin. Use a scope read after the stream reconnects.
    untrack(() => {
      void capabilities.freshClientPreferencesScope().then((scope) => {
        if (!cancelled && overview.connection === "live" && scope) disconnect = pluginInstallations.init(scope);
      });
    });

    return () => {
      cancelled = true;
      disconnect?.();
    };
  });
}

/** Device view, workspace, drafts and appearance follow the client preferences scope of this gateway. */
export function connectClientPreferences(capabilities: GatewayCapabilities, settings: SettingsState): void {
  $effect(() => {
    // On a gateway switch the new connection can arrive before its preferences.
    const scope = devicePreferences.viewScope;

    if (scope && !devicePreferences.view.repeatSuggestions) untrack(() => clearRepeatHistory(scope));
  });

  $effect(() => {
    const scope = capabilities.clientPreferencesScope;

    if (scope)
      return untrack(() => {
        const offView = devicePreferences.connectView(scope);
        const offPlan = todayPlan.connect(scope);
        const offWorkspace = window.canopyConversation ? undefined : connectWorkspace(scope);

        return () => {
          offView();
          offPlan();
          offWorkspace?.();
        };
      });
  });

  $effect(() => {
    const scope = capabilities.clientPreferencesScope;

    if (scope)
      untrack(() => {
        connectRecentThreadProject(scope);
        webDrafts.connect(scope);
      });
  });

  // A pull request link saved for a thread being created resumes on any page, also after a reload once it exists.
  $effect(() => {
    if (capabilities.clientPreferencesScope && webDrafts.ready && webDrafts.scope) untrack(() => resumeSavedLinks());
  });

  $effect(() => {
    void capabilities.clientPreferencesScope;

    if (settings.loaded && devicePreferences.viewLoaded)
      untrack(() => {
        const initial = legacyDeviceView(settings.user);

        // A saved choice on this device wins, including an explicit expansion of Thread details.
        if (capabilities.offerOnboarding || settings.user.version === 0n) initial.threadPanelCollapsed = true;
        devicePreferences.initializeView(initial);
      });
  });

  $effect(() => {
    if (settings.loaded && appearanceState.connected) appearanceState.initialize(settings.user.appearance);
  });
}

interface OverviewFollowers {
  readonly overview: OverviewState;
  readonly settings: SettingsState;
  readonly models: ModelCatalogState;
  readonly capabilities: GatewayCapabilities;
  readonly botsEnabled: () => boolean;
}

/**
 * Settings, model catalogs, the bot list, the update center and shared reads follow pushed changes instead of
 * polling; stream gaps renegotiate the gateway's capabilities and refresh the shared reads.
 */
export function followOverview({ overview, settings, models, capabilities, botsEnabled }: OverviewFollowers): void {
  $effect(() => overview.subscribe((update) => settings.apply(update)));

  $effect(() => overview.subscribe((update) => models.apply(update)));

  $effect(() => (botsEnabled() ? botList.follow(overview) : undefined));

  $effect(() => updateCenter.follow(overview, capabilities));

  let wasLive = false;

  // The initial snapshot increments resyncs just before the stream goes live. Plugin setup already
  // checks the scope on each live connection. Keep a fallback when that check cannot run.
  $effect(() => {
    const connection = overview.connection;
    const resyncs = overview.resyncs;

    untrack(() => {
      if (connection === "live") {
        wasLive = true;

        if (capabilities.state === "ready" && capabilities.clientPreferencesScope) return;
      }

      if (connection === "unavailable" || (connection === "reconnecting" && wasLive) || resyncs > 1)
        void capabilities.reload();
    });
  });

  // Shared reads (worker records, agent environment, …) follow the stream's events and its gaps.
  const invalidation = new OverviewInvalidation(queries, bffReadKey);

  $effect(() =>
    overview.subscribe((update) => {
      invalidation.apply(update);

      if (update.change.case === "thread" && update.change.value.deletedAt) {
        threadCache.forget(update.change.value.id);
        todayPlan.forget(update.change.value.id);
      }

      if (update.change.case === "workerRecordsChanged") forgetWorkspaceRefs();
    }),
  );

  $effect(() => {
    const resyncs = overview.resyncs;

    if (resyncs > 0) untrack(() => invalidation.synced(overview.workers, overview.threads.values(), resyncs > 1));
  });
}
