import { browser } from "$app/env";
import { activityNotchSettingsPath, rendererSettingsNavigation, settingsSectionEnabled } from "@canopy/ui/settings";
import type { GatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";

export * from "@canopy/ui/settings";

export function webSettingsSections(modules: readonly string[], capabilities?: GatewayCapabilities) {
  const desktop = browser ? window.canopyDesktop : undefined;
  const sections = rendererSettingsNavigation(desktop ? "desktop" : "web", modules);

  return sections.filter(
    (section) =>
      (section.href !== activityNotchSettingsPath || Boolean(desktop?.setActivityNotch)) &&
      settingsSectionEnabled(section.href, modules) &&
      (capabilities?.supports(section.href) ?? true),
  );
}
