import { Schema } from "effect";
import { caption, displayText, Identifier, checkPluginJson } from "@canopy/domain/plugin-package";

export {
  isPluginPackagePath,
  parsePluginManifest,
  parsePluginShortcutSequence,
  type PluginCommand,
  type PluginComponent,
  type PluginLayer,
  type PluginManifest,
} from "@canopy/domain/plugin-package";

const optional = Schema.optionalKey;

const maxChildren = 64;
const maxViewNodes = 256;
const maxCanvases = 2;
const maxImages = 16;
const maxSceneItems = 256;
const maxPathPoints = 256;
const maxScenePoints = 4096;
export const MAX_PLUGIN_CANVAS_FRAME_RATE = 120;

const Coordinate = Schema.Finite.check(Schema.isBetween({ minimum: -4, maximum: 4 }));
const Dimension = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(4));
const LineWidth = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(0.25));
const SemanticColor = Schema.Literals(["foreground", "muted", "accent", "success", "warning", "danger"]);

const Paint = Schema.Union([
  SemanticColor,
  Schema.String.check(Schema.isPattern(/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/iu)),
]);

const Animation = Schema.Struct({
  dx: Coordinate,
  dy: Coordinate,
  duration: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 120_000 })),
  repeat: optional(Schema.Boolean),
  opacity: optional(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
});

const Position = { x: Coordinate, y: Coordinate };
const Box = { ...Position, width: Dimension, height: Dimension };

const Shape = Schema.Union([
  Schema.Struct({ type: Schema.Literal("rect"), ...Box, color: Paint, animation: optional(Animation) }),
  Schema.Struct({
    type: Schema.Literal("circle"),
    ...Position,
    radius: Dimension,
    color: Paint,
    animation: optional(Animation),
  }),
  Schema.Struct({
    type: Schema.Literal("path"),
    points: Schema.mutable(
      Schema.Array(Schema.mutable(Schema.Tuple([Coordinate, Coordinate]))).check(
        Schema.isMinLength(2),
        Schema.isMaxLength(maxPathPoints),
      ),
    ),
    width: LineWidth,
    color: Paint,
    animation: optional(Animation),
  }),
  Schema.Struct({ type: Schema.Literal("image"), ...Box, asset: Identifier, animation: optional(Animation) }),
]);

const Scene = Schema.Struct({
  items: Schema.mutable(Schema.Array(Shape).check(Schema.isMaxLength(maxSceneItems))),
  audio: optional(Identifier),
  frameRate: optional(Schema.Literals([30, 60, MAX_PLUGIN_CANVAS_FRAME_RATE])),
}).check(
  Schema.makeFilter(
    ({ items }) =>
      items.reduce((total, item) => total + (item.type === "path" ? item.points.length : 0), 0) <= maxScenePoints ||
      "Plugin scene has too many path points",
  ),
);

export type PluginScene = typeof Scene.Type;

export type PluginShape = typeof Shape.Type;

export type PluginAnimation = typeof Animation.Type;

export type PluginSemanticColor = typeof SemanticColor.Type;

const Layout = Schema.Struct({
  type: Schema.Literals(["Stack", "Row"]),
  gap: optional(Schema.Literals(["none", "xs", "sm", "md", "lg"])),
  align: optional(Schema.Literals(["start", "center", "end", "stretch"])),
  justify: optional(Schema.Literals(["start", "center", "end", "between"])),
});

const Leaf = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("Text"),
    text: displayText(4096),
    tone: optional(Schema.Literals(["default", "muted", "accent", "success", "warning", "danger"])),
    weight: optional(Schema.Literals(["normal", "medium", "semibold"])),
  }),
  Schema.Struct({
    type: Schema.Literal("Button"),
    label: caption(120),
    action: Identifier,
    variant: optional(Schema.Literals(["primary", "secondary", "ghost", "danger"])),
  }),
  Schema.Struct({
    type: Schema.Literal("Input"),
    label: caption(120),
    action: Identifier,
    value: optional(displayText(1024)),
    placeholder: optional(displayText(120)),
  }),
  Schema.Struct({
    type: Schema.Literal("Toggle"),
    label: caption(120),
    action: Identifier,
    checked: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("Original") }),
  Schema.Struct({ type: Schema.Literal("Canvas"), scene: Scene }),
  Schema.Struct({
    type: Schema.Literal("Image"),
    asset: Identifier,
    alt: displayText(250),
    fit: optional(Schema.Literals(["cover", "contain"])),
  }),
]);

export type PluginView = (typeof Layout.Type & { children: PluginView[] }) | typeof Leaf.Type;

const Node: Schema.Codec<PluginView> = Schema.suspend((): Schema.Codec<PluginView> => View);

const View = Schema.Union([
  Schema.Struct({
    ...Layout.fields,
    children: Schema.mutable(Schema.Array(Node).check(Schema.isMaxLength(maxChildren))),
  }),
  Leaf,
]);

const decodeView = Schema.decodeUnknownSync(View);

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Plugin views are decoded at this I/O boundary.
export function parsePluginView(value: unknown): PluginView {
  checkPluginJson(value);
  const root = decodeView(value, { onExcessProperty: "error" });
  const pending: PluginView[] = [root];
  let nodeCount = 1;
  let hasOriginal = false;
  let canvases = 0;
  let images = 0;

  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.type === "Stack" || node.type === "Row") {
      nodeCount += node.children.length;

      if (nodeCount > maxViewNodes) throw new Error("Plugin view has too many nodes.");
      pending.push(...node.children);
    } else if (node.type === "Original") {
      if (hasOriginal) throw new Error("Plugin view can include Original at most once.");
      hasOriginal = true;
    } else if (node.type === "Canvas") {
      canvases += 1;

      if (canvases > maxCanvases) throw new Error("Plugin view has too many canvases.");
    } else if (node.type === "Image") {
      images += 1;

      if (images > maxImages) throw new Error("Plugin view has too many images.");
    }
  }

  return root;
}
