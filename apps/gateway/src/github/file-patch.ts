import { Schema } from "effect";

export const file = Schema.Struct({
  filename: Schema.String,
  previous_filename: Schema.optional(Schema.String),
  status: Schema.String,
  additions: Schema.Number,
  deletions: Schema.Number,
  patch: Schema.optional(Schema.String),
  blob_url: Schema.String,
});

export const storedFile = Schema.Struct({ ...file.fields, patch_state: Schema.String });

export function projectFile(f: typeof file.Type) {
  const state = patchState(f);

  return { ...f, patch: state === "available" ? (f.patch ?? "") : "", patch_state: state };
}

function patchState(f: typeof file.Type) {
  const patch = f.patch;
  const lines = patch?.split("\n") ?? [];

  const oversized =
    !!patch &&
    (Buffer.byteLength(patch) > 262_144 ||
      lines.length > 4000 ||
      lines.filter((line) => line.startsWith("+")).length < f.additions ||
      lines.filter((line) => line.startsWith("-")).length < f.deletions);

  return oversized
    ? "truncated"
    : patch
      ? "available"
      : f.status === "renamed" && !f.additions && !f.deletions
        ? "rename"
        : !f.additions && !f.deletions
          ? "binary"
          : "unavailable";
}
