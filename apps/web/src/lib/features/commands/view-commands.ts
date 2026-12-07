import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import { viewMemory } from "#lib/features/navigation/view-memory.svelte.ts";
import { viewIds, views } from "#lib/features/navigation/views.ts";
import type { Command } from "./registry.ts";

/**
 * Mod+1…6 go to the rail's views, to the page the user left there. A turned-off module leads to the setting that
 * turns it on, like its muted rail item.
 */
export function viewCommands(settings: SettingsState): Command[] {
  return viewIds.map((id, index) => {
    const view = views[id];
    const off = Boolean(view.module && settings.loaded && !settings.moduleEnabled(view.module));

    return {
      id: view.binding,
      title: `Go to ${view.label}`,
      group: "actions",
      icon: view.icon,
      keywords: `view navigation switch ${view.label.toLowerCase()}`,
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
