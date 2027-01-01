import { setImmediate } from "node:timers/promises";
import { Option, Schema } from "effect";
import { isJsonArray, isNumber, parseJson, type JsonValue } from "@canopy/domain/json";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import type { CreativeRecipe, CreativeTarget } from "@canopy/domain/creative-preview";
import type { FileMutation } from "../files/file-mutation.ts";
import { readPinnedRange } from "../files/thread-files.ts";

const decodeHeader = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      schemaVersion: Schema.Literal(1),
      root: Schema.String,
      files: Schema.Array(
        Schema.Struct({
          path: Schema.String,
          sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
        }),
      ),
      entry: Schema.String,
      props: Schema.optionalKey(Schema.String),
      scale: Schema.Finite.check(Schema.isGreaterThan(0)),
    }),
  ),
  { onExcessProperty: "error" },
);

const invalid = () => new Error("Canopy could not match the layer to its source. Render the preview again.");

// The producer uses relative paths. Never let a ".." step leave the workspace,
// even temporarily, or normalize an invalid component out of the path.
function relativeTo(base: string[], path: string): string[] {
  const parts = path.split("/");
  let up = 0;

  while (parts[up] === "..") up++;

  if (up > base.length) throw invalid();
  const resolved = [...base.slice(0, base.length - up), ...parts.slice(up)];

  if (resolved.length && !validExactThreadFilePath("./" + resolved.join("/"))) throw invalid();

  return resolved;
}

function header(manifest: string, text: string) {
  const data = Option.getOrUndefined(decodeHeader(text));

  if (!data) throw invalid();
  const directory = manifest.split("/").slice(1, -1);
  const root = data.root === "." ? directory : relativeTo(directory, data.root);

  function resolve(path: string) {
    const parts = relativeTo(root, path);

    if (!parts.length || parts.some((part) => part.toLowerCase() === "node_modules")) throw invalid();

    return "./" + parts.join("/");
  }

  const recipe: CreativeRecipe = {
    entry: resolve(data.entry),
    ...(data.props !== undefined && { props: resolve(data.props) }),
    scale: data.scale,
  };

  return { files: data.files, resolve, recipe };
}

/** Skip unneeded rows as bytes. Hold only the current line across reads, including split UTF-8 characters. */
async function scan(file: FileMutation, first: number, last: number, visit: (line: string) => void) {
  const { size } = file.stat();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const parts: string[] = [];
  let row = 0;
  let deadline = performance.now() + 8;

  for (let offset = 0; offset < size;) {
    const bytes = readPinnedRange(file, offset, Math.min(128 * 1024, size - offset));
    offset += bytes.length;
    let start = 0;

    while (start < bytes.length) {
      const end = bytes.indexOf(10, start);

      if (row >= first) {
        const tail = bytes.subarray(start, end === -1 ? bytes.length : end);

        if (tail.includes(0)) throw invalid();

        if (end === -1) parts.push(decoder.decode(tail, { stream: true }));
        else {
          const text = decoder.decode(tail);
          visit(parts.length ? parts.join("") + text : text);
          parts.length = 0;
        }
      }

      if (end === -1) break;

      if (++row > last) return;
      start = end + 1;
    }

    if (performance.now() >= deadline) {
      await setImmediate();
      deadline = performance.now() + 8;
    }
  }

  if (parts.length) visit(parts.join("") + decoder.decode());
}

export async function readRow(file: FileMutation, row: number): Promise<string> {
  let result: string | undefined;
  await scan(file, row, row, (line) => {
    result = line;
  });

  if (!result) throw invalid();

  return result;
}

const index = (value: JsonValue | undefined): value is number =>
  isNumber(value) && Number.isSafeInteger(value) && value >= 0;

function references(line: string, files: number) {
  const row = parseJson(line);

  if (row === null) return;

  if (!isJsonArray(row) || (row.length !== 2 && row.length !== 4)) throw invalid();
  const [file, offset, owner, position] = row;

  if (!index(file) || file >= files || !index(offset)) throw invalid();

  if (row.length === 2) return { file, offset };

  if (!index(owner) || owner >= files || !index(position)) throw invalid();

  return { file, offset, owner, position };
}

export type SourceLocation = Pick<CreativeTarget, "role" | "path" | "sha256" | "offset"> & {
  file: number;
  occurrences: number;
};

export async function readRecipe(file: FileMutation, manifest: string) {
  return header(manifest, await readRow(file, 0)).recipe;
}

export async function sourceIndex(file: FileMutation, manifest: string, row: number, count: boolean) {
  if (!Number.isSafeInteger(row + 1) || row < 0) throw invalid();
  const { files, resolve, recipe } = header(manifest, await readRow(file, 0));
  const selected = references(await readRow(file, row + 1), files.length);
  const locations: SourceLocation[] = [];

  function add(role: SourceLocation["role"], file: number, offset: number) {
    const source = files[file];

    if (!source) throw invalid();
    const path = resolve(source.path);

    if (!/\.(?:tsx|jsx|js)$/i.test(path) || locations.some((item) => item.path === path && item.file !== file))
      throw invalid();
    locations.push({ role, path, sha256: source.sha256, offset, file, occurrences: 0 });
  }

  if (selected) {
    add("layer", selected.file, selected.offset);

    if (selected.owner !== undefined) add("owner", selected.owner, selected.position);
  }

  // Counts include instances before this row. Rescan instead of indexing every source offset in memory.
  if (count && locations.length)
    await scan(file, 1, Infinity, (line) => {
      const item = references(line, files.length);

      if (!item) return;

      for (const location of locations)
        if (
          (item.file === location.file && item.offset === location.offset) ||
          (item.owner === location.file && item.position === location.offset)
        )
          location.occurrences++;
    });

  return { recipe, locations };
}
