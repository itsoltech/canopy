import { create } from "@bufbuild/protobuf";
import { DeviceArtifactManifestSchema, WorkspaceCopyEntrySchema, type WorkspaceCopyEntry } from "@canopy/contracts";
import { COPY_FRAME_BYTES, copySafePath } from "@canopy/domain/workspace-copy";
import { createHash } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, writeSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { withSkillDirectory, type SkillDirectory } from "../agent-environment/skill-directory.ts";
import { exactLocation } from "../files/file-mutation.ts";
import { pinImageRoot, type ImageRoot } from "../images/export-root.ts";
import { insideImageRoot } from "../images/export-source.ts";
import {
  checkManifest,
  digest,
  inputFormats,
  integrity,
  MAX_BYTES,
  MAX_ENTRIES,
  MAX_NAMES_BYTES,
  MAX_OUTPUTS,
  outputFormats,
  recordingFile,
  refused,
  rootName,
  sizeLimit,
} from "./manifest.ts";

import type { ArtifactWriter } from "./frames.ts";

export interface Snapshot {
  manifest: ReturnType<typeof createManifest>;
  hashes: Map<string, string>;
  frames: Map<string, string[]>;
}

/** Never canonicalize an untrusted source through the filesystem. The assigned root opens its descendants. */
function sourcePath(path: string, roots: readonly ImageRoot[]) {
  if (
    !path ||
    path.length > 4096 ||
    path.includes("\0") ||
    path.split(/[\\/]/).includes("..") ||
    /^[/\\]{2}/.test(path)
  )
    throw refused("Choose a build in this thread's workspace or attachments.");
  const full = isAbsolute(path) ? path : resolve(roots[0]?.path ?? "", path);
  const pin = roots.find((r) => insideImageRoot(r.path, full) || insideImageRoot(r.canonical, full));

  if (!pin) throw refused("Choose a build in this thread's workspace or attachments.");
  const rel = relative(insideImageRoot(pin.path, full) ? pin.path : pin.canonical, full);

  if (!copySafePath(rel.split(sep).join("/"))) throw refused();
  pin.verify();

  return { pin, full: join(pin.canonical, rel) };
}

interface Item {
  full: string;
  entry: WorkspaceCopyEntry;
  version: string;
}

function item(full: string, path: string, symlink = ""): Item {
  const info = lstatSync(full, { bigint: true });
  const directory = info.isDirectory();

  if (!(directory || (symlink ? info.isSymbolicLink() : info.isFile() && info.nlink === 1n)))
    throw refused("Choose a regular build file or a self-contained application bundle.");
  const mode = Number(info.mode & 0o777n);

  return {
    full,
    entry: create(WorkspaceCopyEntrySchema, {
      path,
      directory,
      symlink,
      mode,
      size: directory || symlink ? 0n : info.size,
    }),
    version: `${info.dev}:${info.ino}:${info.mode}:${info.size}:${info.ctimeNs}:${info.mtimeNs}`,
  };
}

function scanApp(full: string) {
  let bytes = 0n;
  let names = 0;
  const items = [item(full, "payload.app")];

  function descend(directory: SkillDirectory, prefix: string, depth: number) {
    if (depth > 47) throw sizeLimit();

    for (const name of directory.names(MAX_ENTRIES - items.length)) {
      const path = prefix + "/" + name;
      const child = directory.entry(name);

      if (!child || !copySafePath(name) || name.includes("/") || name.toLowerCase() === ".git") throw refused();
      const next = item(join(directory.path, name), path, child.kind === "link" ? directory.readLink(name) : "");
      bytes += next.entry.size;
      names += Buffer.byteLength(path) + Buffer.byteLength(next.entry.symlink);

      if (items.length >= MAX_ENTRIES || bytes > BigInt(MAX_BYTES) || names > MAX_NAMES_BYTES) throw sizeLimit();
      items.push(next);

      if (child.kind === "directory") {
        const sub = directory.child(name);

        try {
          descend(sub, path, depth + 1);
        } finally {
          sub.close();
        }
      }
    }
  }

  const scanned = withSkillDirectory(full, (directory) => {
    descend(directory, "payload.app", 1);

    return items;
  });

  if (!scanned) throw refused();

  return scanned;
}

function createManifest(format: string, entries: WorkspaceCopyEntry[], sha256: string) {
  return create(DeviceArtifactManifestSchema, {
    format,
    entries,
    bytes: entries.reduce((sum, e) => sum + e.size, 0n),
    sha256,
  });
}

/** Copy from the checked open file, with bounded memory. No frame is visible until all versions are verified. */
export async function copyPinnedFile(
  pin: ImageRoot,
  source: string,
  target: string,
  size: bigint,
  buffer: Buffer,
  check: () => void,
  frames?: string[],
) {
  const parts = relative(pin.canonical, source).split(sep);
  const file = pin.open(parts);

  try {
    const before = file.stat();
    const opened = file.path();

    const within =
      insideImageRoot(pin.canonical, opened) &&
      exactLocation(opened, join(pin.canonical, relative(pin.canonical, opened)));

    if (!within || !before.regular || before.links !== 1 || BigInt(before.size) !== size) throw integrity();
    const out = openSync(target, "wx", 0o600);

    try {
      const hash = createHash("sha256");

      for (let position = 0; position < before.size;) {
        check();
        const count = Math.min(buffer.length, before.size - position);

        for (let got = 0; got < count;) {
          const amount = file.read(buffer, got, count - got, position + got);

          if (!amount) throw integrity();
          got += amount;
        }

        const bytes = buffer.subarray(0, count);
        hash.update(bytes);

        if (frames) frames.push(createHash("sha256").update(bytes).digest("hex"));

        for (let written = 0; written < count;) {
          const amount = writeSync(out, buffer, written, count - written);

          if (!amount) throw integrity();
          written += amount;
        }

        position += count;

        if (count === buffer.length) await Bun.sleep(0);
      }

      const after = file.stat();

      if (
        after.size !== before.size ||
        after.version !== before.version ||
        after.links !== 1 ||
        !exactLocation(file.path(), opened)
      )
        throw integrity();
      pin.verify();
      check();

      return hash.digest("hex");
    } finally {
      closeSync(out);
    }
  } finally {
    file.close();
  }
}

async function snapshot(
  pin: ImageRoot,
  space: string,
  format: string,
  scan: () => Item[],
  check: () => void,
): Promise<Snapshot> {
  check();
  pin.verify();
  const items = scan();
  const entries = items.map((next) => next.entry);
  const manifest = createManifest(format, entries, "0".repeat(64));
  checkManifest(manifest, outputFormats.has(format));
  const hashes = new Map<string, string>();
  const frames = new Map<string, string[]>();
  const buffer = Buffer.allocUnsafe(COPY_FRAME_BYTES);

  for (const [index, { full, entry }] of items.entries()) {
    check();
    const staged = join(space, entry.path);

    if (entry.directory) mkdirSync(staged, { mode: 0o700 });
    else if (!entry.symlink) {
      const pieces: string[] | undefined = entry.size > BigInt(COPY_FRAME_BYTES) ? [] : undefined;

      if (pieces) frames.set(entry.path, pieces);
      hashes.set(entry.path, await copyPinnedFile(pin, full, staged, entry.size, buffer, check, pieces));
    }

    if (index % 32 === 31) await Bun.sleep(0);
  }

  const end = scan();

  if (
    end.length !== items.length ||
    end.some(
      (value, i) =>
        value.entry.path !== items[i]?.entry.path ||
        value.version !== items[i]?.version ||
        value.entry.symlink !== items[i]?.entry.symlink,
    )
  )
    throw integrity();
  pin.verify();
  check();
  manifest.sha256 = digest(format, entries, hashes);

  return { manifest, hashes, frames };
}

export function exportBuild(roots: readonly ImageRoot[], path: string, space: string, check: () => void) {
  const { pin, full } = sourcePath(path, roots);
  const format = extname(full).slice(1).toLowerCase();

  if (!inputFormats.has(format)) throw refused("Choose an APK, AAB, IPA or .app directory.");

  return snapshot(pin, space, format, () => (format === "app" ? scanApp(full) : [item(full, rootName(format))]), check);
}

export function exportCapture(pin: ImageRoot, format: string, space: string, check: () => void) {
  return snapshot(
    pin,
    space,
    format,
    () => {
      const names =
        format === "mp4"
          ? withSkillDirectory(pin.canonical, (dir) => dir.names(MAX_OUTPUTS).filter(recordingFile))
          : ["capture.png"];

      if (!names?.includes(rootName(format))) throw refused("The device did not produce the requested capture.");

      return names.map((name) => item(join(pin.canonical, name), name));
    },
    check,
  );
}

/** Atomically publish a verified capture directory under an unguessable name without replacing an existing entry. */
export function publishCapture(space: string, pin: ImageRoot, check: () => void) {
  const done = withSkillDirectory(dirname(space), (stage) =>
    withSkillDirectory(pin.canonical, (destination) => {
      check();
      pin.verify();
      stage.move(basename(space), destination);

      return true;
    }),
  );

  if (!done) throw refused("The thread's attachments directory changed.");

  return join(pin.path, basename(space));
}

/** Both cache hits and same-worker routes materialize independently verified private bytes for this call. */
export async function materializeSnapshot(space: string, writer: ArtifactWriter, check: () => void) {
  const pin = pinImageRoot(space);
  const buffer = Buffer.allocUnsafe(COPY_FRAME_BYTES);

  for (const [index, file] of writer.manifest.entries.entries()) {
    check();

    if (file.directory || file.symlink) continue;

    const hash = await copyPinnedFile(
      pin,
      join(pin.canonical, file.path),
      join(writer.space, file.path),
      file.size,
      buffer,
      check,
    );

    writer.hashes.set(file.path, hash);

    if (index % 32 === 31) await Bun.sleep(0);
  }

  writer.verify();
}
