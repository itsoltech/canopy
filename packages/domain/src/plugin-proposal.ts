import { Schema } from "effect";
import {
  PLUGIN_MANIFEST_MAX_BYTES,
  PLUGIN_PACKAGE_PATH_MAX_UNITS,
  PLUGIN_ZIP_MAX_ENTRIES,
} from "./plugin-package/index.ts";

export const PLUGIN_PROPOSAL_TOOL = "propose_plugin";
export const PLUGIN_PROPOSAL_MAX_ARGUMENTS = 256 * 1024;
export const PLUGIN_PROPOSAL_ENTRY = "plugin.js";

// The bot tools also cap each string at 100,000 units.
const toolString = Schema.String.check(Schema.isMaxLength(100_000));

const asset = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(PLUGIN_PACKAGE_PATH_MAX_UNITS)).annotate({
    description: "Exact relative media path declared in the manifest, for example assets/icon.png.",
  }),
  data_base64: toolString
    .check(Schema.isMinLength(1))
    .annotate({ description: "Standard padded base64 for static PNG or PCM WAV bytes." }),
});

export const ProposePlugin = Schema.Struct({
  manifest_json: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(PLUGIN_MANIFEST_MAX_BYTES)).annotate({
    description: "JSON text for canopy.plugin.json at the ZIP root.",
  }),
  source: toolString.annotate({
    description: 'Self-contained JavaScript source for plugin.js. Use "" if a settings-only manifest omits entry.',
  }),
  assets: Schema.optionalKey(
    Schema.Array(asset)
      .check(Schema.isMaxLength(PLUGIN_ZIP_MAX_ENTRIES - 2))
      .annotate({ description: "One entry per distinct media path declared in the manifest." }),
  ),
});

export type PluginProposalArgs = typeof ProposePlugin.Type;

export const PLUGIN_PROPOSAL_PARAMETERS = Schema.decodeUnknownSync(Schema.JsonObject)(
  Schema.toJsonSchemaDocument(ProposePlugin, { onExcessProperty: "error" }).schema,
);

export const PLUGIN_PROPOSAL_DESCRIPTION =
  "Create a reviewable Canopy web and desktop plugin ZIP only when the owner explicitly asks for a plugin. " +
  "The owner opens Review plugin and chooses Activate plugin to enable it locally. Settings → Plugins manages activation. " +
  'Use a manifest with id, name, version such as "1.0.0", apiVersion 1, and contributions. Add entry "plugin.js" for executable contributions. ' +
  "Write self-contained synchronous handlers such as exports.render = function ({ model, event }) { return { type: 'Text', text: 'Example' }; }. " +
  "Handlers run in an isolated client runtime without DOM, network, filesystem, or Node APIs. " +
  "Use contributions.commands with id, title and run to open a panel, or add presentation 'page' for a page. " +
  "For components use target, mode and render, for example threads.listRow in replace mode or app.content in decorate mode. " +
  "Views support Stack, Row, Text, Button, Input, Toggle, Image, Canvas and Original. Buttons use action with an export name or a supported host action. " +
  "Layers use id, target, position and render. For app.window use belowContent or aboveContent and return a Canvas. " +
  'For a mascot or status indicator, subscribe a layer with events: ["activity.changed"]. Read model.activity for its current combined-work status. ' +
  "Possible states are idle, working, approval, answer, completed and failed. " +
  'Declare a single desktop widget with contributions.desktopWidget: {render: "exportName", events?: ["activity.changed"]}. ' +
  "After activation, the owner opts in by choosing a placement in Settings → Plugin settings → [plugin name]. " +
  'To see individual actors, declare activity on the component, layer, widget, or command view. Choose a scope from "current", "project", and "gateway", and optionally select fields from "tools", "usage", "messages", and "messageText". ' +
  'On render and activity.snapshot, read model.workActivity?.actors. Each actor has id, kind ("agent", "subagent", or "bot"), state, and optional tools, usage, and message metadata. ' +
  'For a speech bubble containing actual replies, declare "messageText" and read actor.messages[].text, with textTruncated when abbreviated. ' +
  "For up to 24 settings, declare contributions.settings: {fields: [...]} with unique field IDs. Each field has id, label, optional description, type and default. " +
  'Use type "toggle" with a boolean default, "text" with a single-line default of up to 200 UTF-16 code units (empty allowed), or "select" with up to 24 options [{value, label}] and a matching default. ' +
  "Read the current values by field ID in model.settings. A settings-only plugin may omit entry and supply an empty source. " +
  "For media, map asset IDs to relative PNG or WAV paths in manifest.assets and supply those same paths in assets. " +
  "Keep the complete JSON arguments within 256 KiB.";
