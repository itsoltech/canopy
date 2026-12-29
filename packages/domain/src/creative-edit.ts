import { Option, Schema } from "effect";
import { validExactThreadFilePath } from "./thread-files.ts";

const exactPath = Schema.String.check(Schema.makeFilter(validExactThreadFilePath));
const hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const revision = Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/));
const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const positive = Schema.Int.check(Schema.isGreaterThan(0));
const role = Schema.Literals(["layer", "owner"]);
const field = Schema.Literals(["text", "fontSize", "left", "top", "from", "durationInFrames"]);

const values = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  fontSize: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  left: Schema.optionalKey(Schema.Finite),
  top: Schema.optionalKey(Schema.Finite),
  from: Schema.optionalKey(Schema.Int),
  durationInFrames: Schema.optionalKey(positive),
});

const controls = { values, editable: Schema.Array(field) };
const location = { role, path: exactPath, sha256: hash, offset: index };
const target = Schema.Struct({ ...location, ...controls, occurrences: positive, line: positive });

const recipe = Schema.Struct({
  entry: exactPath,
  props: Schema.optionalKey(exactPath),
  scale: Schema.Finite.check(Schema.isGreaterThan(0)),
});

const rootIdentity = Schema.String.check(Schema.isMinLength(1));

const inspection = Schema.Struct({
  kind: Schema.Literal("inspection"),
  revision,
  rootIdentity,
  recipe: Schema.optionalKey(recipe),
  targets: Schema.Array(target),
});

const job = Schema.Struct({
  kind: Schema.Literal("job"),
  id: Schema.String.check(Schema.isMinLength(1)),
  state: Schema.Literals(["rendering", "ready", "failed", "cancelled"]),
  revision: Schema.optionalKey(revision),
  changed: Schema.Boolean,
  message: Schema.optionalKey(Schema.String),
});

const action = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("inspect"), revision, row: Schema.optionalKey(index) }),
  Schema.Struct({
    kind: Schema.Literal("start"),
    revision,
    rootIdentity,
    recipe,
    trusted: Schema.Literal(true),
    edit: Schema.optionalKey(Schema.Struct({ ...location, row: index, changes: values })),
  }),
  Schema.Struct({ kind: Schema.Literals(["status", "cancel"]), id: Schema.String.check(Schema.isMinLength(1)) }),
]);

export type CreativeAction = typeof action.Type;

export type CreativeField = typeof field.Type;

export type CreativeValues = typeof values.Type;

export type CreativeTarget = typeof target.Type;

export type CreativeControls = Pick<CreativeTarget, "values" | "editable">;

export type CreativeRecipe = typeof recipe.Type;

export type CreativeInspection = typeof inspection.Type;

export type CreativeJob = typeof job.Type;

export type CreativeResult = CreativeInspection | CreativeJob;

const decodeAction = Schema.decodeUnknownOption(Schema.fromJsonString(action), { onExcessProperty: "error" });

const decodeResult = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Union([inspection, job])), {
  onExcessProperty: "error",
});

export function parseCreativeAction(text: string): CreativeAction {
  const parsed = Option.getOrUndefined(decodeAction(text));

  if (!parsed || (parsed.kind === "start" && parsed.edit && !Object.keys(parsed.edit.changes).length))
    throw new Error("The edit is invalid. Check the values and project paths.");

  return parsed;
}

export function parseCreativeResult(text: string): CreativeResult {
  const parsed = Option.getOrUndefined(decodeResult(text));

  if (!parsed) throw new Error("Canopy could not read the edit result. Reopen the preview.");

  return parsed;
}
