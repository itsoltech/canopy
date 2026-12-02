import type { JsonObject } from "@canopy/domain/json";
import type { DesktopPluginWidgetPlacement } from "@canopy/ui/desktop";
import type { PluginPackage } from "../installation/package.ts";
import {
  defaultWidgetPlacement,
  resolvePluginSettings,
  resolveWidgetPlacement,
  type StoredSettings,
} from "./preferences.ts";

interface Preferences {
  readonly settings: JsonObject;
  readonly placement: DesktopPluginWidgetPlacement;
}

export class ApprovedPluginPreferences {
  #saved = $state.raw<ReadonlyMap<PluginPackage, Preferences>>(new Map());
  #blocked = $state.raw<ReadonlySet<PluginPackage>>(new Set());
  readonly #disabled = new WeakMap<DesktopPluginWidgetPlacement, DesktopPluginWidgetPlacement>();
  readonly #defaults = new WeakMap<PluginPackage, JsonObject>();

  settingsFor(plugin: PluginPackage): JsonObject {
    const stored = this.#saved.get(plugin)?.settings ?? this.#defaults.get(plugin);

    if (stored) return stored;

    const defaults = resolvePluginSettings(plugin);
    this.#defaults.set(plugin, defaults);

    return defaults;
  }

  widgetPlacementFor(plugin: PluginPackage): DesktopPluginWidgetPlacement {
    const placement = this.#saved.get(plugin)?.placement ?? defaultWidgetPlacement;

    if (!placement.enabled || !this.#blocked.has(plugin)) return placement;
    const disabled = this.#disabled.get(placement) ?? Object.freeze({ ...placement, enabled: false });
    this.#disabled.set(placement, disabled);

    return disabled;
  }

  resolve(
    plugin: PluginPackage,
    settings?: typeof StoredSettings.Type,
    placement?: DesktopPluginWidgetPlacement,
  ): Preferences {
    const previous = this.#saved.get(plugin);
    const nextSettings = resolvePluginSettings(plugin, settings, previous?.settings ?? this.#defaults.get(plugin));
    const nextPlacement = resolveWidgetPlacement(placement, previous?.placement);

    if (previous?.settings === nextSettings && previous.placement === nextPlacement) return previous;

    return { settings: nextSettings, placement: nextPlacement };
  }

  replace(preferences: ReadonlyMap<PluginPackage, Preferences>) {
    if (
      this.#saved.size !== preferences.size ||
      [...preferences].some(([plugin, value]) => this.#saved.get(plugin) !== value)
    ) {
      this.#saved = preferences;
    }

    this.#filterBlocked((plugin) => preferences.get(plugin)?.placement.enabled === true);
  }

  disableLocally(plugin: PluginPackage) {
    if (!this.#blocked.has(plugin)) this.#blocked = new Set([...this.#blocked, plugin]);
  }

  allowLocally(plugin: PluginPackage) {
    this.#filterBlocked((blocked) => blocked !== plugin);
  }

  #filterBlocked(keep: (plugin: PluginPackage) => boolean) {
    const blocked = [...this.#blocked].filter(keep);

    if (blocked.length !== this.#blocked.size) this.#blocked = new Set(blocked);
  }
}
