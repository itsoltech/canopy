import type { Command } from "#lib/features/commands/registry.ts";
import { bindingProblem, normalizeBinding } from "#lib/features/commands/binding-keys.ts";
import { goto } from "$app/navigation";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { parsePluginShortcutSequence, type PluginCommand, type PluginLayer } from "../contract.ts";
import { pluginInstallations, type PluginPackage } from "../installation/state.svelte.ts";
import { callPluginCommand, pluginEnabled } from "./execution.ts";
import { workActivityTarget } from "./work-activity.svelte.ts";

export function layerKey(plugin: PluginPackage, layer: PluginLayer): string {
  return `${plugin.digest}:${layer.id}`;
}

interface Request {
  plugin: PluginPackage;
  layer: PluginLayer;
  command: PluginCommand;
}

class PluginInput {
  pending = $state.raw<Request>();
  active = $state.raw<Request>();
  panel = $state.raw<{ plugin: PluginPackage; command: PluginCommand }>();
  muted = $state(false);
  #keys: string[] = [];
  #last = 0;

  request(entry: Request) {
    if (pluginEnabled(entry.plugin)) this.pending = entry;
  }

  openPanel(plugin: PluginPackage, command: PluginCommand) {
    if (pluginEnabled(plugin)) this.panel = { plugin, command };
  }

  start() {
    const next = this.pending;

    if (!next || !pluginEnabled(next.plugin)) return;
    this.pending = undefined;
    this.active = next;
    void callPluginCommand(next.plugin, next.command.run).catch(() => {
      if (this.active === next) this.stop();
    });
  }

  stop() {
    this.pending = undefined;
    this.active = undefined;
    this.#keys = [];
  }

  matches(plugin: PluginPackage, layer: PluginLayer): boolean {
    return this.active?.plugin === plugin && this.active.layer.id === layer.id && pluginEnabled(plugin);
  }

  keydown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && this.active) {
      this.stop();
      event.preventDefault();
      event.stopImmediatePropagation();

      return;
    }

    if (this.active || this.pending || event.defaultPrevented || event.repeat || event.isComposing) return;
    const entries = [...interactiveCommands()];

    if (!entries.length) return;

    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
      this.#keys = [];

      return;
    }

    if (
      event
        .composedPath()
        .some(
          (target) =>
            target instanceof HTMLElement &&
            (target.isContentEditable || target.matches("input, textarea, select, dialog")),
        )
    ) {
      this.#keys = [];

      return;
    }

    if (!/^Key[A-Z]$/.test(event.code)) {
      this.#keys = [];

      return;
    }

    if (event.timeStamp - this.#last > 600) this.#keys = [];
    this.#last = event.timeStamp;
    this.#keys = [...this.#keys.slice(-2), event.code.slice(3)];

    for (const entry of entries) {
      const shortcut = entry.command.shortcut ? parsePluginShortcutSequence(entry.command.shortcut) : undefined;

      if (!shortcut || this.#keys.slice(-shortcut.length).join(" ") !== shortcut.join(" ")) continue;
      event.preventDefault();
      this.#keys = [];
      this.request(entry);

      return;
    }
  };
}

export const pluginInput = new PluginInput();

function pluginPagePath(plugin: PluginPackage, command: PluginCommand) {
  return `/plugins/${encodeURIComponent(plugin.manifest.id)}/${encodeURIComponent(command.id)}`;
}

function interactiveLayer(plugin: PluginPackage, id: string | undefined) {
  return plugin.manifest.contributions.layers?.find(
    (layer) =>
      layer.id === id &&
      layer.target === "app.window" &&
      layer.position === "aboveContent" &&
      layer.input === "interactive",
  );
}

function* interactiveCommands(): Generator<Request> {
  for (const plugin of pluginInstallations.active) {
    for (const command of plugin.manifest.contributions.commands ?? []) {
      const layer = interactiveLayer(plugin, command.activateLayer);

      if (layer) yield { plugin, command, layer };
    }
  }
}

export function pluginCommands(overview: OverviewState, getProfile: () => string): Command[] {
  return pluginInstallations.active.flatMap((plugin) =>
    (plugin.manifest.contributions.commands ?? []).flatMap((command): Command[] => {
      const layer = interactiveLayer(plugin, command.activateLayer);

      if (command.activateLayer && !layer) return [];
      const hotkey = command.shortcut ? normalizeBinding(command.shortcut) : undefined;

      return [
        {
          id: `plugin.${plugin.manifest.id}:${command.id}`,
          title: command.title,
          detail: plugin.manifest.name,
          group: "actions",
          hotkey: hotkey && !bindingProblem(hotkey) ? hotkey : undefined,
          run: () => {
            if (layer) pluginInput.request({ plugin, layer, command });
            else if (command.presentation === "page") {
              const profile = getProfile();
              const target = workActivityTarget(overview, command.activity?.scope);
              const state = target && profile ? { pluginActivityOrigin: { profile, target } } : {};

              return goto(pluginPagePath(plugin, command), { state });
            } else pluginInput.openPanel(plugin, command);
          },
        },
      ];
    }),
  );
}
