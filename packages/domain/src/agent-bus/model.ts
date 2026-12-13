import { ItemStatus, type Item } from "@canopy/contracts";
import { Option, Schema } from "effect";
import { parseObject } from "../json.ts";
import { modelFormat, validExactThreadFilePath } from "../thread-files.ts";

const distance = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
const range = (minimum: number, maximum: number) => Schema.Finite.check(Schema.isBetween({ minimum, maximum }));

const check = Schema.Struct({
  label: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(48)),
  axis: Schema.Literals(["x", "y", "z"]),
  x: Schema.Finite,
  y: Schema.Finite,
  z: Schema.Finite,
  expected: distance,
});

const nodeName = Schema.String.check(Schema.isMaxLength(160));

const animation = Schema.Struct({
  clip: Schema.optionalKey(nodeName),
  playing: Schema.optionalKey(Schema.Boolean),
  time: Schema.optionalKey(range(0, 86400)),
  speed: Schema.optionalKey(range(0.1, 4)),
  loop: Schema.optionalKey(Schema.Boolean),
});

const modelView = Schema.Struct({
  path: Schema.String.annotate({
    description: "Exact workspace path, e.g. ./parts/bracket.stl. Use literal spaces.",
  }).check(
    Schema.makeFilter((path) => validExactThreadFilePath(path) && modelFormat(path) !== undefined, {
      message: "Use an exact ./ path to an STL, OBJ, 3MF, GLB, glTF or FBX file in this thread's workspace.",
    }),
  ),
  mode: Schema.optionalKey(Schema.Literals(["solid", "wire", "cad", "material", "weights"])),
  view: Schema.optionalKey(Schema.Literals(["iso", "front", "back", "top", "bottom", "left", "right"])),
  azimuth: Schema.optionalKey(range(-360, 360)),
  elevation: Schema.optionalKey(range(-90, 90)),
  zoom: Schema.optionalKey(range(0.25, 10)),
  lighting: Schema.optionalKey(Schema.Boolean),
  rig: Schema.optionalKey(Schema.Boolean),
  shadows: Schema.optionalKey(Schema.Boolean),
  studio: Schema.optionalKey(Schema.Boolean),
  intensity: Schema.optionalKey(range(0.1, 3)),
  select: Schema.optionalKey(
    nodeName.annotate({ description: "Exact node or bone name. An empty string clears the selection." }),
  ),
  focus: Schema.optionalKey(Schema.Boolean),
  isolate: Schema.optionalKey(Schema.Boolean),
  hidden: Schema.optionalKey(Schema.Array(nodeName).check(Schema.isMaxLength(64))),
  animation: Schema.optionalKey(
    animation.annotate({
      description: "Set a clip by name, time in seconds, playing, speed or loop. Omitted fields keep their values.",
    }),
  ),
  refresh: Schema.optionalKey(Schema.Boolean),
  unit: Schema.optionalKey(Schema.Literals(["mm", "cm", "in"])),
  caption: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(160))),
  expected: Schema.optionalKey(
    Schema.Struct({
      x: Schema.optionalKey(distance),
      y: Schema.optionalKey(distance),
      z: Schema.optionalKey(distance),
    }).annotate({ description: "Target overall dimensions along the model axes." }),
  ),
  tolerance: Schema.optionalKey(distance.annotate({ description: "Absolute tolerance in model units (default 0.1)." })),
  checks: Schema.optionalKey(
    Schema.Array(check)
      .check(Schema.isMaxLength(6))
      .annotate({
        description:
          "Each check measures between the nearest mesh intersections on either side of (x,y,z) along axis. " +
          "Place the point inside a wall or at a bore center. Use native model coordinates.",
      }),
  ),
});

export type ModelView = typeof modelView.Type;

export const showModel = {
  name: "show_model",
  description:
    "Guide a live 3D preview in this thread. The user can enable Follow agent in the 3D sidebar. " +
    "Call again within or across turns. Camera changes reuse the file. Set refresh:true after writing it. " +
    "For the same path, omit expected, checks, tolerance or unit to keep them. " +
    "Sending expected replaces all target axes. Sending checks replaces the list. " +
    "For GLB, glTF or FBX use material (default), solid, wire or weights. Select a bone to inspect weights. " +
    "Toggle rig, studio and shadows. Focus or isolate a selected node. hidden replaces the list of hidden names. " +
    "For STL, OBJ and 3MF use solid, wire or cad. OBJ and 3MF also support material. " +
    "STL/OBJ default to mm. 3MF always uses its native unit. " +
    "With +Z up, iso looks from (3.6,-5,3.2). Angles use degrees. Azimuth 0 looks from -Y and increases toward +X. " +
    "CAD uses orthographic top (default), bottom, front, back, left or right views. Put the feature to highlight first in checks. " +
    "updated:true only confirms the request was recorded. It cannot confirm file existence, visibility or measurements.",
  args: modelView,
  mutates: true,
} as const;

const decodeView = Schema.decodeUnknownOption(Schema.fromJsonString(modelView), { onExcessProperty: "error" });

/** Revalidate transcript inputs before a client follows a preview request. */
export function modelViewOf(item: Item): ModelView | undefined {
  if (item.parentItemId || item.status !== ItemStatus.COMPLETED || item.content.case !== "agentBusCall")
    return undefined;
  const call = item.content.value;

  if (call.toolName !== showModel.name || call.isError || parseObject(call.resultJson)["updated"] !== true)
    return undefined;

  return parseModelView(call.argumentsJson);
}

export function parseModelView(json: string): ModelView | undefined {
  return Option.getOrUndefined(decodeView(json));
}

export type ModelRequest = { id: string; seq: bigint; view: ModelView };

function mergeScene(previous: ModelView, next: ModelView): ModelView {
  const { rig, shadows, studio, intensity, select, isolate, hidden, animation } = next;
  const { time, ...player } = previous.animation ?? {};
  const seek = animation?.clip === undefined || animation.clip === player.clip;

  return {
    ...previous,
    ...(rig !== undefined && { rig }),
    ...(studio !== undefined && { studio }),
    ...(shadows !== undefined && { shadows }),
    ...(intensity !== undefined && { intensity }),
    ...(select !== undefined && { select }),
    ...(isolate !== undefined && { isolate }),
    ...(hidden && { hidden }),
    ...(animation && { animation: { ...player, ...(seek && time !== undefined && { time }), ...animation } }),
    focus: next.focus ?? false,
  };
}

// Recover the plan for this exact path, including a refresh followed by a camera move in one batch.
export function resolveModelView(history: readonly ModelRequest[], index: number, after = -1n) {
  const last = history[index]!.view;
  const path = last.path;
  let mode: ModelView["mode"];
  let view: ModelView["view"];
  let projection: ModelView["view"];
  let lighting: boolean | undefined;
  let azimuth: number | undefined;
  let elevation: number | undefined;
  let zoom: number | undefined;
  let expected: ModelView["expected"];
  let checks: ModelView["checks"];
  let unit: ModelView["unit"];
  let tolerance: number | undefined;
  let refreshAt = -1n;
  let scene: ModelView = { path };

  for (let i = 0; i <= index; i++) {
    const { view: next, seq } = history[i]!;

    if (next.path !== path || seq <= after) continue;
    scene = mergeScene(scene, next);
    expected = next.expected ?? expected;
    checks = next.checks ?? checks;
    unit = next.unit ?? unit;
    tolerance = next.tolerance ?? tolerance;

    if (next.refresh) refreshAt = seq;
    lighting = next.lighting ?? lighting;

    const orbit =
      next.view === "iso" || next.azimuth !== undefined || next.elevation !== undefined || next.zoom !== undefined;

    mode = next.mode ?? (mode === "cad" && orbit ? "solid" : mode);

    if (mode === "cad") {
      if (next.mode) projection = "top";

      if (next.view && next.view !== "iso") projection = next.view;
      continue;
    }

    if (next.view) {
      view = next.view;
      azimuth = elevation = undefined;
    }

    zoom = next.zoom ?? zoom;
    azimuth = next.azimuth ?? azimuth;
    elevation = next.elevation ?? elevation;
  }

  const plan: ModelView = {
    path,
    ...(expected && { expected }),
    ...(checks && { checks }),
    ...(unit && { unit }),
    ...(tolerance !== undefined && { tolerance }),
  };

  const camera =
    mode === "cad"
      ? { ...(projection && { view: projection }) }
      : {
          ...(view && { view }),
          ...(zoom !== undefined && { zoom }),
          ...(azimuth !== undefined && { azimuth }),
          ...(elevation !== undefined && { elevation }),
        };

  const command: ModelView = {
    ...scene,
    ...plan,
    ...camera,
    ...(mode && { mode }),
    ...(lighting !== undefined && { lighting }),
    ...(last.caption && { caption: last.caption }),
  };

  return { command, plan, refreshAt };
}
