import {
  constants,
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  writeFileSync,
  type BigIntStats,
} from "node:fs";
import { dirname, join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { SkillFileSchema, type SkillFile } from "@canopy/contracts";
import {
  checkSkillPath,
  skillDigest,
  skillManifestDigest,
  SKILL_FILE_BYTES,
  SKILL_FILE_COUNT,
  SKILL_TOTAL_BYTES,
} from "@canopy/domain/skill-artifact";
import { instructionDirectory } from "./files.ts";

export interface SkillTree {
  readonly exists: boolean;
  readonly files: SkillFile[];
  readonly manifestChecksum: string;
  readonly checksum: string;
  readonly directories: string[];
}

export const absentSkillChecksum = skillDigest(Buffer.from("absent"));
const emptyManifest = skillManifestDigest([]);

export function inspectSkillDirectory(path: string): BigIntStats | undefined {
  instructionDirectory(dirname(path), false);

  try {
    const stat = lstatSync(path, { bigint: true });

    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error("Skill destinations must be regular directories without symlinks.");

    return stat;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}

function checkUnchanged(path: string, before: BigIntStats): void {
  const after = lstatSync(path, { bigint: true });

  if (
    after.dev !== before.dev ||
    after.ino !== before.ino ||
    after.mode !== before.mode ||
    after.size !== before.size ||
    after.mtimeNs !== before.mtimeNs ||
    after.ctimeNs !== before.ctimeNs
  )
    throw new Error("Local skill changed during reading.");
}

function readLocalFile(path: string, stat: BigIntStats, scratch?: Buffer) {
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));

  try {
    const opened = fstatSync(descriptor, { bigint: true });

    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size)
      throw new Error("Local skill file changed during reading.");

    // The extra byte detects growth even if the file was already at the size limit.
    const bytes = readSkillBytes(
      Number(opened.size) + 1,
      (buffer, offset) => readSync(descriptor, buffer, offset, buffer.length - offset, null),
      scratch,
    );

    if (bytes.length !== Number(opened.size)) throw new Error("Local skill file changed during reading.");
    checkUnchanged(path, stat);

    return { bytes, executable: Boolean(opened.mode & 0o111n) };
  } finally {
    closeSync(descriptor);
  }
}

/** Reuse verified artifact bytes and digests only after a complete byte-for-byte read, never by timestamps. */
export function readSkillTree(path: string, verified?: readonly SkillFile[]): SkillTree {
  const root = inspectSkillDirectory(path);

  if (!root)
    return {
      exists: false,
      files: [],
      directories: [],
      manifestChecksum: emptyManifest,
      checksum: absentSkillChecksum,
    };

  const expected = verified && new Map(verified.map((file) => [file.path, file]));
  const files: SkillFile[] = [];
  const directories: string[] = [];
  let scratch: Buffer | undefined;
  let total = 0;
  let entries = 0;

  const walk = (directory: string, prefix: string, before: BigIntStats) => {
    for (const name of readdirSync(directory)) {
      entries++;

      if (entries > SKILL_FILE_COUNT * 2) throw new Error("Too many entries in the local skill folder.");
      const relative = prefix ? `${prefix}/${name}` : name;
      checkSkillPath(relative);
      const absolute = join(directory, name);
      const stat = lstatSync(absolute, { bigint: true });

      if (stat.isSymbolicLink()) throw new Error("Symlinks inside a skill are not allowed.");

      if (stat.isDirectory()) {
        directories.push(relative);
        walk(absolute, relative, stat);
        continue;
      }

      if (!stat.isFile() || stat.size > SKILL_FILE_BYTES || files.length >= SKILL_FILE_COUNT)
        throw new Error("Local skill contains a special file or exceeds the file limits.");

      const size = Number(stat.size);
      total += size;

      if (total > SKILL_TOTAL_BYTES) throw new Error("Local skill exceeds 25 MiB.");
      const candidate = expected?.get(relative);
      const compare = candidate?.content.length === size;

      if (compare && (!scratch || scratch.length < size + 1))
        scratch = Buffer.alloc(Math.min(SKILL_FILE_BYTES + 1, Math.max(size + 1, (scratch?.length ?? 0) * 2)));

      const { bytes, executable } = readLocalFile(absolute, stat, compare ? scratch : undefined);

      if (compare && bytes.equals(candidate.content)) {
        files.push(candidate.executable === executable ? candidate : { ...candidate, executable });
        continue;
      }

      // A conflict report or swap can outlive this read. Never let the shared buffer escape.
      files.push(
        create(SkillFileSchema, {
          path: relative,
          content: compare ? Buffer.from(bytes) : bytes,
          checksum: skillDigest(bytes),
          executable,
        }),
      );
    }

    checkUnchanged(directory, before);
  };

  walk(path, "", root);
  instructionDirectory(dirname(path), false);
  const manifestChecksum = skillManifestDigest(files);

  return {
    exists: true,
    files,
    directories,
    manifestChecksum,
    checksum: skillDigest(Buffer.from(JSON.stringify([manifestChecksum, directories.sort()]))),
  };
}

export function readSkillBytes(
  max: number,
  read: (buffer: Buffer, offset: number) => number,
  scratch?: Buffer,
): Buffer {
  const buffer = scratch ? scratch.subarray(0, max) : Buffer.alloc(max);
  let length = 0;

  while (length < buffer.length) {
    const count = read(buffer, length);

    if (!count) break;
    length += count;
  }

  return buffer.subarray(0, length);
}

export function writeSkillTree(path: string, files: readonly SkillFile[], directories: readonly string[] = []): void {
  instructionDirectory(path, true);

  for (const directory of directories) {
    checkSkillPath(directory);
    instructionDirectory(join(path, directory), true);
  }

  for (const file of files) {
    checkSkillPath(file.path);
    const destination = join(path, file.path);
    instructionDirectory(dirname(destination), true);
    const descriptor = openSync(destination, "wx", file.executable ? 0o700 : 0o600);

    try {
      writeFileSync(descriptor, file.content);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
  }
}
