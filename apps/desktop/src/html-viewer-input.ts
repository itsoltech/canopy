import { Schema } from "effect";
import { HTML_DOCUMENT_BYTES } from "@canopy/domain/visual-html-source";
import { validVisualTheme } from "@canopy/domain/visuals";

export const ViewerInput = Schema.Struct({
  specJson: Schema.String.check(Schema.isMaxLength(HTML_DOCUMENT_BYTES * 6 + 64)),
  title: Schema.String.check(Schema.isMaxLength(200)),
});

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const Color = Text(100);
export const ViewerId = Text(200).check(Schema.isMinLength(1));

export const ViewerTheme = Schema.Struct({
  mode: Schema.Literals(["light", "dark"]),
  scale: Schema.Number.check(Schema.isBetween({ minimum: 0.75, maximum: 1.5 })),
  colors: Schema.Struct({
    canvas: Color,
    surface: Color,
    panel: Color,
    hover: Color,
    ink: Color,
    muted: Color,
    border: Color,
    accent: Color,
    action: Color,
    "action-hover": Color,
    "on-accent": Color,
    info: Color,
    success: Color,
    warning: Color,
    danger: Color,
  }),
}).check(Schema.makeFilter(validVisualTheme));

export const ViewerStart = Schema.Struct({
  ...ViewerInput.fields,
  id: ViewerId,
  theme: Schema.optionalKey(ViewerTheme),
});

export const ViewerCommand = Schema.Struct({
  type: Schema.Literal("host"),
  message: Schema.Union([
    Schema.Struct({ type: Schema.Literal("theme"), theme: ViewerTheme }),
    Schema.Struct({ type: Schema.Literal("visibility"), visible: Schema.Boolean }),
    Schema.Struct({ type: Schema.Literal("reduced_motion"), reduced: Schema.Boolean }),
    Schema.Struct({ type: Schema.Literal("reset") }),
  ]),
});

/** The standalone viewer receives one document on its private process channel. */
export const ViewerRequest = Schema.Struct({ ...ViewerInput.fields, theme: ViewerTheme });

export const ViewerResponse = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["ready", "opened"]) }),
  Schema.Struct({ type: Schema.Literal("error"), message: Text(500) }),
]);
