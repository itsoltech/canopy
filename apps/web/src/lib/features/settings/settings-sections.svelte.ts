import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { memorySettingsPath, pendingHabitCount } from "#lib/features/memory/habit-suggestions.svelte.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { pluginInstallations } from "#lib/features/plugins/installation/state.svelte.ts";
import {
  pluginSettingsHref,
  pluginSettingsSections,
  pluginsSettingsPath,
} from "#lib/features/plugins/settings/navigation.ts";
import { hasCliUpdates } from "#lib/features/workers/cli-tools.svelte.ts";
import { useSettings } from "./settings-state.svelte.ts";
import { rendererSettingsNavigation, webSettingsSections } from "./sections.ts";
import { useSettingsRoute } from "./settings-route.ts";

/**
 * The settings sections this app and gateway offer, which one is open, and which wait for the user (agent
 * CLI updates on workers): what both the side nav and the narrow-screen section menu show.
 */
export function useSettingsSections() {
  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  const overview = useOverview();
  const route = useSettingsRoute();
  const builtIn = $derived(webSettingsSections(settings.enabledModules, capabilities));
  const sections = $derived([...builtIn, ...pluginSettingsSections(pluginInstallations.active)]);
  const pluginHref = $derived(route.params.pluginId ? pluginSettingsHref(route.params.pluginId) : undefined);

  const hinted = $derived(new Set(overview && hasCliUpdates(overview.workers) ? ["/settings/workers"] : []));

  const isActive = (href: string) => {
    if (href.startsWith(`${pluginsSettingsPath}/`)) return href === pluginHref;

    return route.url.pathname === href || (href !== pluginsSettingsPath && route.url.pathname.startsWith(`${href}/`));
  };

  return {
    get all() {
      return sections;
    },
    get current() {
      // A direct link can open a section that is hidden from this client's navigation.
      return (
        sections.find((section) => isActive(section.href)) ??
        rendererSettingsNavigation("desktop", settings.enabledModules).find(
          (section) => isActive(section.href) || (Boolean(pluginHref) && section.href === pluginsSettingsPath),
        )
      );
    },
    get habitCount() {
      return sections.some((section) => section.href === memorySettingsPath)
        ? pendingHabitCount(overview, capabilities)
        : 0;
    },
    isActive,
    hinted: (href: string) => hinted.has(href),
  };
}
