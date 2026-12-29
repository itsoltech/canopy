import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { Schema } from "effect";
import { parseCreativePreview } from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import { checkFileRoot } from "../files/file-root.ts";
import { openFileMutation } from "../files/file-mutation-open.ts";
import { exactLocation, fileChanged, type FileMutation } from "../files/file-mutation.ts";
import { hashMutation, readPinnedRange } from "../files/thread-files.ts";
import { directoryIdentity } from "../files/thread-directory-path.ts";
import { isWithin } from "../git/worktrees.ts";

const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const source = Schema.Struct({ path: Schema.String, sha256: digest });

const inputs = Schema.Struct({
  project: Schema.String,
  projectIdentity: digest,
  entry: source,
  props: Schema.optionalKey(source),
  out: Schema.String,
  folderIdentity: digest,
});

const guard = Schema.Struct({
  revision: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/)),
  rootIdentity: digest,
  inputs,
  saved: Schema.optionalKey(source),
});

export type EditGuard = typeof guard.Type;

export const parseEditGuard = Schema.decodeUnknownSync(Schema.fromJsonString(guard));

/** Stable across writes to the directory, including the render's own output. */
export function folderIdentity(path: string) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });

  if (!stat?.isDirectory() || !exactLocation(realpathSync.native(path), path)) throw fileChanged();

  return directoryIdentity(`${path}:${stat.dev}:${stat.ino}:${stat.birthtimeNs}`);
}

function inputFile(root: string, path: string) {
  if (!isAbsolute(path) || !validExactThreadFilePath("./" + relative(root, path).split(sep).join("/")))
    throw fileChanged();
  const file = openFileMutation(path, "read", [root]);

  try {
    const sha256 = hashMutation(file);
    file.verify();

    return { path, sha256 };
  } finally {
    file.close();
  }
}

// A new package.json closer to the entry would change the project picked by Remotion.
function projectIdentity(root: string, project: string, entry: string) {
  if (!isWithin(root, project) || !isWithin(project, entry)) throw fileChanged();

  for (let folder = dirname(entry); ; folder = dirname(folder)) {
    const pkg = lstatSync(join(folder, "package.json"), { throwIfNoEntry: false });

    if (exactLocation(folder, project)) {
      if (!pkg?.isFile()) throw fileChanged();

      return folderIdentity(project);
    }

    if (pkg || dirname(folder) === folder) throw fileChanged();
  }
}

export function captureInputs(
  root: string,
  project: string,
  entry: string,
  props: string | undefined,
  out: string,
): EditGuard["inputs"] {
  if (!isAbsolute(root) || !isAbsolute(out) || !isWithin(root, out)) throw fileChanged();

  return {
    entry: inputFile(root, entry),
    ...(props !== undefined && { props: inputFile(root, props) }),
    project,
    projectIdentity: projectIdentity(root, project, entry),
    out,
    folderIdentity: folderIdentity(dirname(out)),
  };
}

// Keep a UTF-8 BOM in the text. The offsets are UTF-16 indices in the original file.
export function readPinnedText(file: FileMutation, sha256?: string) {
  const { size } = file.stat();
  const hash = sha256 === undefined ? undefined : createHash("sha256");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: sha256 !== undefined });
  const parts: string[] = [];

  for (let offset = 0; offset < size;) {
    const bytes = readPinnedRange(file, offset, Math.min(256 * 1024, size - offset));

    if (bytes.includes(0)) throw fileChanged("The layer no longer matches its source. Render the preview again.");
    hash?.update(bytes);
    parts.push(decoder.decode(bytes, { stream: true }));
    offset += bytes.length;
  }

  if (hash && hash.digest("hex") !== sha256)
    throw fileChanged("The layer no longer matches its source. Render the preview again.");
  parts.push(decoder.decode());

  return parts.join("");
}

export function readGuardedText(root: string, path: string) {
  const file = openFileMutation(path, "read", [root]);

  try {
    const text = readPinnedText(file);
    file.verify();

    return text;
  } finally {
    file.close();
  }
}

export function checkedPreview(root: string, out: string, revision: string) {
  const preview = parseCreativePreview(readGuardedText(root, out));

  if (preview.revision !== revision)
    throw fileChanged("A newer preview is available. Load the latest version before editing.");

  return preview;
}

export function checkOutput(out: string, expected: EditGuard) {
  const root = realpathSync(process.cwd());
  checkFileRoot(root, expected.rootIdentity);

  if (
    !exactLocation(out, expected.inputs.out) ||
    !isWithin(root, out) ||
    folderIdentity(dirname(out)) !== expected.inputs.folderIdentity
  )
    throw fileChanged();

  return root;
}

/** Check the actual arguments before reading props or launching project code. */
export function checkRender(
  expected: EditGuard,
  entry: string,
  props: string | undefined,
  out: string,
  project?: string,
) {
  const initial = expected.inputs;

  if (
    !exactLocation(entry, initial.entry.path) ||
    !exactLocation(props ?? "", initial.props?.path ?? "") ||
    (project !== undefined && !exactLocation(project, initial.project))
  )
    throw fileChanged();
  checkPublication(out, expected);
}

// Used at startup and again under the same lock as the manifest replacement.
export function checkPublication(out: string, expected: EditGuard) {
  const root = checkOutput(out, expected);
  const { inputs, saved } = expected;

  if (saved && !validExactThreadFilePath(saved.path)) throw fileChanged();
  const edited = saved && join(root, saved.path);

  // The snapshot preceded the edit. The write receipt supersedes the old hash for that file.
  for (const input of [inputs.entry, inputs.props]) {
    if (!input || (edited && exactLocation(edited, input.path))) continue;

    if (inputFile(root, input.path).sha256 !== input.sha256) throw fileChanged();
  }

  if (saved && edited && inputFile(root, edited).sha256 !== saved.sha256) throw fileChanged();

  if (projectIdentity(root, inputs.project, inputs.entry.path) !== inputs.projectIdentity) throw fileChanged();
  checkOutput(out, expected);

  return checkedPreview(root, out, expected.revision);
}
