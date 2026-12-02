import { Schema } from "effect";
import { caption, displayText, Identifier, lineBreak } from "./fields.ts";

export const PLUGIN_SETTING_TEXT_MAX_UNITS = 200;

const SettingText = displayText(PLUGIN_SETTING_TEXT_MAX_UNITS).check(
  Schema.makeFilter((value) => !lineBreak.test(value) || "Expected single-line settings text"),
);

const settingDetails = {
  id: Identifier,
  label: caption(120),
  description: Schema.optionalKey(displayText(400)),
};

const SettingOption = Schema.Struct({ value: caption(100), label: caption(120) });

const SelectSetting = Schema.Struct({
  ...settingDetails,
  type: Schema.Literal("select"),
  default: SettingOption.fields.value,
  options: Schema.Array(SettingOption).check(Schema.isMinLength(1), Schema.isMaxLength(24)),
}).check(
  Schema.makeFilter(
    ({ options }) => new Set(options.map(({ value }) => value)).size === options.length || "Duplicate option values",
  ),
  Schema.makeFilter(
    ({ options, default: defaultValue }) =>
      options.some(({ value }) => value === defaultValue) || "Select default must match an option value",
  ),
);

const SettingField = Schema.Union([
  Schema.Struct({ ...settingDetails, type: Schema.Literal("toggle"), default: Schema.Boolean }),
  Schema.Struct({ ...settingDetails, type: Schema.Literal("text"), default: SettingText }),
  SelectSetting,
]);

export const Settings = Schema.Struct({
  fields: Schema.Array(SettingField).check(
    Schema.isMaxLength(24),
    Schema.makeFilter(
      (fields) => new Set(fields.map(({ id }) => id)).size === fields.length || "Duplicate setting IDs",
    ),
  ),
});

export type PluginSettings = typeof Settings.Type;

export type PluginSettingField = typeof SettingField.Type;

export type PluginSettingValue = PluginSettingField["default"];

const isSettingText = Schema.is(SettingText);
const isBoolean = Schema.is(Schema.Boolean);

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Values are validated when read from local storage.
export function isPluginSettingValue(field: PluginSettingField, value: unknown): value is PluginSettingValue {
  switch (field.type) {
    case "toggle":
      return isBoolean(value);
    case "text":
      return isSettingText(value);
    case "select":
      return field.options.some((option) => option.value === value);
  }
}
