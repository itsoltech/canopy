import type { JsonObject } from "@canopy/domain/json";
import { Identifier, isPluginSettingValue, PLUGIN_SETTING_TEXT_MAX_UNITS } from "@canopy/domain/plugin-package";
import type { DesktopPluginWidgetPlacement } from "@canopy/ui/desktop";
import { Schema } from "effect";
import type { PluginPackage } from "../installation/package.ts";

const coordinate = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

export const StoredWidgetPlacement = Schema.Struct({
  enabled: Schema.Boolean,
  display: Schema.optionalKey(Schema.Int),
  x: coordinate,
  y: coordinate,
});

export const StoredSettings = Schema.Record(
  Identifier,
  Schema.Union([Schema.Boolean, Schema.String.check(Schema.isMaxLength(PLUGIN_SETTING_TEXT_MAX_UNITS))]),
).check(Schema.isMaxProperties(24));

export const defaultWidgetPlacement: DesktopPluginWidgetPlacement = Object.freeze({ enabled: false, x: 1, y: 1 });
const emptyPluginSettings: JsonObject = Object.freeze({});

export function resolvePluginSettings(
  plugin: PluginPackage,
  saved?: typeof StoredSettings.Type,
  previous?: JsonObject,
): JsonObject {
  const fields = plugin.manifest.contributions.settings?.fields;

  if (!fields?.length) return emptyPluginSettings;

  const entries = fields.map((field) => {
    const stored = saved && Object.hasOwn(saved, field.id) ? saved[field.id] : undefined;

    return [field.id, isPluginSettingValue(field, stored) ? stored : field.default] as const;
  });

  if (previous && entries.every(([id, value]) => previous[id] === value)) return previous;

  return Object.freeze(Object.fromEntries(entries));
}

export function resolveWidgetPlacement(
  saved?: DesktopPluginWidgetPlacement,
  previous?: DesktopPluginWidgetPlacement,
): DesktopPluginWidgetPlacement {
  if (!saved) return defaultWidgetPlacement;

  if (
    previous?.enabled === saved.enabled &&
    previous.display === saved.display &&
    previous.x === saved.x &&
    previous.y === saved.y
  ) {
    return previous;
  }

  return Object.freeze(saved);
}
