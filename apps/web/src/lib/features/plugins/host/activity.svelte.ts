import { getContext, setContext } from "svelte";
import type { PluginActivityState } from "@canopy/domain/plugin-package";
import { activityStatus } from "#lib/features/desktop/activity-notch.ts";
import { activitySources } from "#lib/features/desktop/activity-sources.ts";
import type { GatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";

class PluginActivity {
  #state = $state<PluginActivityState>();
  #subscribers = $state(0);
  #clock = $state(0);

  constructor(overview: OverviewState, settings: SettingsState, gateway: GatewayCapabilities) {
    $effect(() => {
      const sources = this.#subscribers > 0 ? activitySources(overview, settings, gateway) : undefined;

      if (!sources) {
        this.#state = undefined;

        return;
      }

      void this.#clock;
      const { state, expiresAt } = activityStatus(sources);
      this.#state = state;

      if (!Number.isFinite(expiresAt)) return;
      const timer = setTimeout(() => this.#clock++, Math.min(2_147_483_647, Math.max(0, expiresAt - Date.now())));

      return () => clearTimeout(timer);
    });
  }

  get state(): PluginActivityState | undefined {
    return this.#state;
  }

  subscribe(): () => void {
    this.#subscribers++;

    return () => this.#subscribers--;
  }
}

const key = Symbol("plugin-activity");

export const providePluginActivity = (overview: OverviewState, settings: SettingsState, gateway: GatewayCapabilities) =>
  setContext(key, new PluginActivity(overview, settings, gateway));

export const usePluginActivity = () => getContext<PluginActivity>(key);
