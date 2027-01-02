import { rendererDestinationByName, rendererDestinations } from "@canopy/ui/settings";
import type { GatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import { viewMemory } from "#lib/features/navigation/view-memory.svelte.ts";
import { viewIds, views } from "#lib/features/navigation/views.ts";
import type { Command } from "./registry.ts";

/**
 * Mod+number opens the last page visited in a rail view. A turned-off module leads to the setting that
 * turns it on, like its muted rail item.
 */
export function viewCommands(settings: SettingsState, capabilities: GatewayCapabilities): Command[] {
  return viewIds
    .filter((id) => id !== "autoresearch" || capabilities.confirms(views[id].home))
    .map((id) => {
      const view = views[id];
      const index = viewIds.indexOf(id);
      const off = Boolean(view.module && settings.loaded && !settings.moduleEnabled(view.module));

      return {
        id: view.binding,
        title: `Go to ${view.label}`,
        group: "actions",
        icon: view.icon,
        keywords: `view navigation switch ${view.label.toLowerCase()} ${destinationKeywords(view.home)}`.trimEnd(),
        hotkey: `Mod+${index + 1}`,
        href: off ? "/settings/general" : viewMemory.href(id),
        detail: off ? "Turned off" : undefined,
        rank: 30 + index,
        suggested: false,
      };
    });
}

/** Shortcuts that move the page or its layout; an open popover or menu holds them. */
const held = (id: string) => id.startsWith("view:") || id === "toggle-sidebar";

/**
 * An open popover of the kit keeps the keyboard: shortcuts that change the view or the sidebar wait until it closes,
 * wherever focus is (a summary opened by hovering, or mention suggestions, leave focus on the page). Passive panels
 * (a validation message), tooltips, toasts and other top-layer overlays outside the kit don't count.
 */
export function shortcutHeld(command: Command): boolean {
  return held(command.id) && document.querySelector('[data-popover-panel="active"]:popover-open:not([inert])') !== null;
}

/** Additional terms for finding views in the command palette. */
const destinationKeywords = (href: string) =>
  href === views.automations.home
    ? "workflows pipelines triggers scheduled tasks"
    : href === views.autoresearch.home
      ? "research experiments hypotheses web sources measurements"
      : (rendererDestinations.find((destination) => destination.href === href)?.keywords ?? "");

/** The palette can open individual Connectors pages directly. */
export function destinationCommands(capabilities: Pick<GatewayCapabilities, "supports">): Command[] {
  const { github, mcpServer, webhooks } = rendererDestinationByName;

  return [
    { destination: github, icon: "github" as const },
    { destination: mcpServer, icon: "share" as const },
    { destination: webhooks, icon: "paper-airplane" as const },
  ].flatMap(({ destination, icon }) =>
    capabilities.supports(destination.href)
      ? [
          {
            id: `destination:${destination.href}`,
            title: destination.path.join(" → "),
            group: "actions" as const,
            icon,
            keywords: `${destination.label.toLowerCase()} ${destination.keywords}`,
            href: destination.href,
            rank: 40,
            suggested: false,
          },
        ]
      : [],
  );
}
