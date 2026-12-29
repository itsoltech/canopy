import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  creativeResourcePath,
  parseCreativeLayer,
  parseCreativePreview,
  type CreativeAction,
  type CreativeControls,
  type CreativeInspection,
  type CreativeLayer,
  type CreativeTarget,
} from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import { checkFileRoot } from "../files/file-root.ts";
import { fileChanged, type FileMutation } from "../files/file-mutation.ts";
import { openFileMutation } from "../files/file-mutation-open.ts";
import { writeThreadFile } from "../files/thread-files.ts";
import { checkedPreview, readPinnedText } from "./edit-guard.ts";
import { readRecipe, readRow, sourceIndex, type SourceLocation } from "./edit-sources-index.ts";
import { elementAt } from "./jsx-element.ts";
import { inspectJsx, patchJsx } from "./jsx.ts";
import { isRevisionPath } from "./publish.ts";

type Start = Extract<CreativeAction, { kind: "start" }>;

const mismatch = () => fileChanged("The layer no longer matches its source. Render the preview again.");

/** Hold every file that authorizes an edit through the last check before writing. */
class Sources {
  readonly root: string;
  readonly identity: string;
  readonly #files = new Map<string, FileMutation>();

  constructor(
    readonly workspace: string,
    expected = "",
  ) {
    if (!isAbsolute(workspace)) throw mismatch();
    this.root = realpathSync(workspace);
    this.identity = checkFileRoot(this.root, expected);
    checkFileRoot(workspace, this.identity);
  }

  absolute(path: string) {
    if (!validExactThreadFilePath(path)) throw mismatch();

    return join(this.root, path);
  }

  pin(path: string) {
    const previous = this.#files.get(path);

    if (previous) return previous;
    const file = openFileMutation(this.absolute(path), "read", [this.root]);
    this.#files.set(path, file);

    return file;
  }

  verify() {
    for (const file of this.#files.values()) file.verify();
    checkFileRoot(this.workspace, this.identity);
  }

  [Symbol.dispose]() {
    for (const file of this.#files.values()) file.close();
  }
}

function checkPreview(files: Sources, path: string, revision: string) {
  const preview = parseCreativePreview(readPinnedText(files.pin(path)));

  if (preview.revision !== revision) throw fileChanged("The preview changed. Open the latest version.");

  return preview;
}

function controls(source: string, location: SourceLocation, layer: CreativeLayer): CreativeControls {
  const { offset, role } = location;

  if (source[offset] !== "<") throw mismatch();
  const found = inspectJsx(source, offset, role);
  const { text, ...other } = found.values;

  // An owner can use its title for a different child. Only the displayed words identify a text control.
  if (text !== undefined && (layer.type !== "title" || text.replace(/\s+/g, " ").trim() !== layer.name))
    return { values: other, editable: found.editable.filter((key) => key !== "text") };

  return found;
}

// Matching a wrapper's prop by value alone is ambiguous for mixed children
// or a literal the layer already supplies itself.
function hasTextExpression(source: string, offset: number) {
  const element = elementAt(source, offset);

  if (!element || element.props.has("children") || element.props.has("dangerouslySetInnerHTML")) return false;

  const children = element.element.children.filter((child) =>
    child.type === "JSXText"
      ? Boolean(child.value.trim())
      : child.type !== "JSXExpressionContainer" || child.expression.type !== "JSXEmptyExpression",
  );

  const [child] = children;

  return (
    children.length === 1 &&
    child?.type === "JSXExpressionContainer" &&
    (child.expression.type === "Identifier" || child.expression.type === "MemberExpression")
  );
}

function lineAt(source: string, offset: number) {
  let line = 1;

  for (let end = source.indexOf("\n"); end !== -1 && end < offset; end = source.indexOf("\n", end + 1)) line++;

  return line;
}

function openIndex(files: Sources, path: string, revision: string) {
  const layers = creativeResourcePath(path, revision, "layers");
  const sources = layers.replace(/\.layers\.jsonl$/, ".sources.jsonl");
  const preview = checkPreview(files, path, revision);

  if (!lstatSync(files.absolute(sources), { throwIfNoEntry: false })) return;

  return { layers, index: files.pin(sources), preview };
}

async function resolveRow(files: Sources, path: string, revision: string, row: number, count: boolean) {
  const sidecar = openIndex(files, path, revision);
  const targets: CreativeTarget[] = [];
  const texts = new Map<string, string>();

  if (!sidecar) return { targets, texts };

  if (sidecar.preview.layers !== "detected") throw mismatch();
  const { locations, recipe } = await sourceIndex(sidecar.index, path, row, count);

  if (!locations.length) return { targets, texts, recipe };
  const layer = parseCreativeLayer(await readRow(files.pin(sidecar.layers), row));
  let checkOwner = false;

  for (const location of locations) {
    const { role, path, sha256, offset, occurrences } = location;

    if (role === "owner" && !checkOwner) continue;
    const source = texts.get(path) ?? readPinnedText(files.pin(path), sha256);
    texts.set(path, source);
    const fields = controls(source, location, layer);

    if (role === "layer" && locations.length > 1 && layer.type === "title" && !fields.editable.includes("text"))
      checkOwner = hasTextExpression(source, offset);

    if (role === "owner" && !fields.editable.includes("text")) continue;
    targets.push({ role, path, sha256, offset, occurrences, line: lineAt(source, offset), ...fields });
  }

  return { targets, texts, recipe };
}

/** A render can refresh a stale preview even after its sources have changed or disappeared. */
export async function inspectRecipe(workspace: string, path: string, revision: string): Promise<CreativeInspection> {
  using files = new Sources(workspace);
  const sidecar = openIndex(files, path, revision);
  const recipe = sidecar && (await readRecipe(sidecar.index, path));
  files.verify();

  return { kind: "inspection", rootIdentity: files.identity, revision, targets: [], ...(recipe && { recipe }) };
}

export async function inspectSources(
  workspace: string,
  path: string,
  revision: string,
  row: number,
): Promise<CreativeInspection> {
  using files = new Sources(workspace);
  const { targets, recipe } = await resolveRow(files, path, revision, row, true);
  files.verify();

  return { kind: "inspection", rootIdentity: files.identity, revision, targets, ...(recipe && { recipe }) };
}

export async function applySource(
  workspace: string,
  path: string,
  action: Start,
  signal?: AbortSignal,
): Promise<string> {
  const { edit, revision, rootIdentity } = action;

  if (!edit) return "";

  if (!action.trusted || !rootIdentity || isRevisionPath(path)) throw mismatch();
  using files = new Sources(workspace, rootIdentity);
  const { targets, texts } = await resolveRow(files, path, revision, edit.row, false);
  signal?.throwIfAborted();
  const target = targets.find((item) => item.role === edit.role);

  if (!target || target.path !== edit.path || target.sha256 !== edit.sha256 || target.offset !== edit.offset)
    throw mismatch();
  const source = texts.get(target.path);
  const changes = Object.keys(edit.changes);

  if (!source || !changes.length || changes.some((key) => !target.editable.some((field) => field === key)))
    throw mismatch();
  const patched = patchJsx(source, target.offset, target.role, edit.changes);
  const bytes = new TextEncoder().encode(patched);

  // No await between checking the selected revision and the pinned compare-and-write.
  checkedPreview(files.root, files.absolute(path), revision);
  files.verify();
  const written = writeThreadFile(files.absolute(target.path), bytes, target.sha256, [files.root]);

  if (!written.sha256) throw mismatch();

  return written.sha256;
}
