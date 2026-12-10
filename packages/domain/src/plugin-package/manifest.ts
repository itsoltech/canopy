import { Schema } from "effect";
import { normalizeBinding } from "../design/keybindings.ts";
import { checkPluginJson, freezePluginJson, isPluginKey } from "./contract-json.ts";
import { caption, Identifier, lineBreak, unsafeDisplay } from "./fields.ts";
import { Settings } from "./settings.ts";

const optional = Schema.optionalKey;

export const PLUGIN_ACTIVITY_EVENT = "activity.changed";

export type PluginActivityState = "idle" | "working" | "approval" | "answer" | "completed" | "failed";

const ActivityEvents = Schema.Array(Schema.Literal(PLUGIN_ACTIVITY_EVENT)).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(1),
);

const ActivityField = Schema.Literals(["tools", "usage", "messages", "messageText"]);

const ActivitySubscription = Schema.Struct({
  scope: Schema.Literals(["current", "project", "gateway"]),
  fields: optional(
    Schema.Array(ActivityField).check(
      Schema.isMaxLength(4),
      Schema.makeFilter((fields) => new Set(fields).size === fields.length || "Duplicate activity fields"),
    ),
  ),
});

export type PluginActivityField = typeof ActivityField.Type;

export type PluginActivitySubscription = typeof ActivitySubscription.Type;

export const PLUGIN_PACKAGE_PATH_MAX_UNITS = 240;

const ExportName = Schema.String.check(
  Schema.isMaxLength(100),
  Schema.isPattern(/^[A-Za-z_$][\w$]*$/u),
  Schema.makeFilter((value) => isPluginKey(value) || "Expected an export name"),
);

const Version = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/u,
  ),
);

export function isPluginPackagePath(value: string): boolean {
  if (
    value.length > PLUGIN_PACKAGE_PATH_MAX_UNITS ||
    unsafeDisplay.test(value) ||
    lineBreak.test(value) ||
    /[\\:%?#<>"|*]/u.test(value)
  ) {
    return false;
  }

  return value.split("/").every((part) => part.trim() === part && part.length > 0 && !part.endsWith("."));
}

const PackagePath = Schema.String.check(
  Schema.makeFilter((value) => isPluginPackagePath(value) || "Expected a relative package path"),
);

export function parsePluginShortcutSequence(shortcut: string): string[] | undefined {
  if (!/^[A-Za-z](?: [A-Za-z]){1,2}$/u.test(shortcut)) return undefined;

  return shortcut.toUpperCase().split(" ");
}

const Component = Schema.Struct({
  target: Identifier,
  mode: Schema.Literals(["replace", "wrap", "decorate"]),
  render: ExportName,
  activity: optional(ActivitySubscription),
});

const Layer = Schema.Struct({
  id: Identifier,
  target: Identifier,
  position: Schema.Literals(["belowContent", "aboveContent"]),
  render: ExportName,
  input: optional(Schema.Literals(["passthrough", "interactive"])),
  events: optional(ActivityEvents),
  activity: optional(ActivitySubscription),
});

const Command = Schema.Struct({
  id: Identifier,
  title: caption(120),
  run: ExportName,
  shortcut: optional(caption(80)),
  activateLayer: optional(Identifier),
  presentation: optional(Schema.Literals(["panel", "page"])),
  activity: optional(ActivitySubscription),
});

const Assets = Schema.Record(Identifier, PackagePath).check(Schema.isMaxProperties(128));

const DesktopWidget = Schema.Struct({
  render: ExportName,
  events: optional(ActivityEvents),
  activity: optional(ActivitySubscription),
});

const Manifest = Schema.Struct({
  id: Identifier,
  name: caption(100),
  version: Version,
  apiVersion: Schema.Literal(1),
  entry: optional(PackagePath),
  assets: optional(Assets),
  contributions: Schema.Struct({
    components: optional(Schema.Array(Component).check(Schema.isMaxLength(128))),
    layers: optional(Schema.Array(Layer).check(Schema.isMaxLength(32))),
    commands: optional(Schema.Array(Command).check(Schema.isMaxLength(32))),
    settings: optional(Settings),
    desktopWidget: optional(DesktopWidget),
  }),
});

export type PluginManifest = typeof Manifest.Type;

export type PluginComponent = typeof Component.Type;

export type PluginLayer = typeof Layer.Type;

export type PluginCommand = typeof Command.Type;

export type PluginDesktopWidget = typeof DesktopWidget.Type;

export class PluginEntryRequiredError extends Error {}

const decodeManifest = Schema.decodeUnknownSync(Manifest);

function checkUnique(ids: string[] | undefined, field: string): void {
  if (ids && new Set(ids).size !== ids.length) throw new Error(`Plugin manifest has duplicate ${field}.`);
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Plugin manifests are decoded at this I/O boundary.
export function parsePluginManifest(value: unknown): PluginManifest {
  checkPluginJson(value);
  const manifest = decodeManifest(value, { onExcessProperty: "error" });
  const { components, layers, commands, desktopWidget } = manifest.contributions;

  if (!manifest.entry && (components?.length || layers?.length || commands?.length || desktopWidget)) {
    throw new PluginEntryRequiredError("Plugin manifest needs a JavaScript entry for its executable contributions.");
  }

  checkUnique(
    components?.map(({ target, mode, render }) => JSON.stringify([target, mode, render])),
    "component contributions",
  );
  checkUnique(
    layers?.map((layer) => layer.id),
    "layer IDs",
  );
  checkUnique(
    commands?.map((command) => command.id),
    "command IDs",
  );
  const layersById = new Map(layers?.map((layer) => [layer.id, layer]));

  for (const { activateLayer, shortcut, presentation, activity } of commands ?? []) {
    if (activateLayer && layersById.get(activateLayer)?.input !== "interactive") {
      throw new Error("Plugin commands can activate only a declared interactive layer.");
    }

    if (activateLayer && presentation) throw new Error("An interactive layer command cannot also open a view.");

    if (activateLayer && activity) throw new Error("Declare activity on the layer activated by this command.");

    if (shortcut && !normalizeBinding(shortcut) && !(activateLayer && parsePluginShortcutSequence(shortcut))) {
      throw new Error("Use a single shortcut or a sequence of two or three letters to activate an interactive layer.");
    }
  }

  freezePluginJson(manifest);

  return manifest;
}
