import type { GatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import type { SettingsState } from "./settings-state.svelte.ts";

export const optionalTools = [
  {
    preference: "showDecisions",
    title: "Decisions",
    description: "Review questions and approval requests from threads and bots in one place.",
  },
  {
    preference: "showActivity",
    title: "Activity",
    description: "See your activity over the past year on a calendar.",
  },
] as const;

export function availableTools(settings: SettingsState, capabilities?: GatewayCapabilities) {
  return {
    showDecisions:
      (settings.moduleEnabled("threads") && (capabilities?.supportsMethod("WatchThread") ?? true)) ||
      (settings.moduleEnabled("bots") && (capabilities?.supportsMethod("GetBot") ?? true)),
    showActivity: capabilities?.supportsMethod("GetOwnerActivity") ?? true,
  };
}
