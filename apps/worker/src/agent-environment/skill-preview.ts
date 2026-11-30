import { create } from "@bufbuild/protobuf";
import { basename, dirname, isAbsolute, parse, relative, resolve, sep } from "node:path";
import { SkillFileSchema, type EnvironmentSkillStatus, type SkillFile } from "@canopy/contracts";
import {
  checkSkillPath,
  SKILL_FILE_BYTES,
  SKILL_FILE_COUNT,
  SKILL_TOTAL_BYTES,
  validateSkillFiles,
} from "@canopy/domain/skill-artifact";
import { inspectSkillCopy, SKILL_INVENTORY_ENTRY_LIMIT } from "./skill-archive.ts";
import { copyChanged, withSkillDirectory, type SkillDirectory } from "./skill-directory.ts";

type SkillRoots = Pick<ReadonlySet<string>, "keys" | "has">;

const linkRefused = () => new Error("A linked skill must point to a folder inside a known device skill directory.");
const inventoryBudget = () => ({ remaining: SKILL_INVENTORY_ENTRY_LIMIT });

function requireSkillPath(path: string, roots: SkillRoots): string {
  for (const known of roots.keys()) {
    const child = relative(known, path);

    if (child && child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child)) return path;
  }

  throw linkRefused();
}

function linkedPath(root: SkillDirectory, name: string): string {
  const link = root.readLink(name);
  const parts = link.split(process.platform === "win32" ? /[\\/]/ : "/").filter((part) => part && part !== ".");
  const firstName = parts.findIndex((part) => part !== "..");

  // Resolving a trailing '..' lexically could silently change what the link means if a previous component is a link.
  if (
    link.includes("\0") ||
    firstName < 0 ||
    (isAbsolute(link) && firstName !== 0) ||
    parts.slice(firstName).includes("..")
  )
    throw linkRefused();
  const target = resolve(root.path, link);

  if (process.platform === "win32" && target.slice(parse(target).root.length).includes(":")) throw linkRefused();

  return target;
}

interface LocalSource {
  readonly parent: SkillDirectory;
  readonly name: string;
  readonly token: string;
}

function hasManifest(parent: SkillDirectory, name: string) {
  const skill = parent.child(name);

  try {
    return skill.entry("SKILL.md")?.kind === "file";
  } finally {
    skill.close();
  }
}

function withLocalSkillLink<T>(
  root: SkillDirectory,
  name: string,
  targetId: string,
  linkToken: string,
  roots: SkillRoots,
  use: (source: LocalSource) => T,
  resolveLink?: (path: string) => string,
): T {
  const target = linkedPath(root, name);
  const path = resolveLink ? resolveLink(target) : requireSkillPath(target, roots);
  const leaf = basename(path);

  const result = withSkillDirectory(dirname(path), (parent) => {
    if (parent.entry(leaf)?.kind !== "directory") throw linkRefused();

    if (resolveLink && !hasManifest(parent, leaf)) throw new Error("The skill needs a regular SKILL.md file.");
    const source = inspectSkillCopy(parent, leaf, targetId, inventoryBudget());

    if (source.kind !== "directory" || inspectSkillCopy(root, name, targetId, { remaining: 1 }).token !== linkToken)
      throw copyChanged();

    return use({ parent, name: leaf, token: source.token });
  });

  if (result === undefined) throw linkRefused();

  return result;
}

function readSkillCopy({ parent, name, token }: LocalSource, targetId: string): SkillFile[] {
  const files: SkillFile[] = [];
  let total = 0;

  const scanned = inspectSkillCopy(parent, name, targetId, inventoryBudget(), (directory, leaf, entry, path) => {
    checkSkillPath(path);

    if (entry.kind === "directory") return;

    if (entry.kind === "link") throw new Error("Symlinks inside a skill are not allowed.");

    if (entry.kind !== "file") throw new Error("A skill can only contain regular files and folders.");

    if (files.length >= SKILL_FILE_COUNT) throw new Error("A skill can contain up to 1,000 files.");

    const file = directory.readFile(leaf, entry, Math.min(SKILL_FILE_BYTES, SKILL_TOTAL_BYTES - total));
    total += file.content.length;
    files.push(create(SkillFileSchema, { path, ...file }));
  });

  if (scanned.kind !== "directory" || scanned.token !== token) throw copyChanged();

  return files;
}

function readSkillSnapshot(
  targetId: string,
  withCurrentSource: <T>(use: (source: LocalSource) => T) => T | undefined,
  expectedToken?: string,
) {
  const snapshot = withCurrentSource((source) => {
    if (expectedToken !== undefined && source.token !== expectedToken) throw copyChanged();

    return { files: readSkillCopy(source, targetId), token: source.token };
  });

  // Reopen the source from its original path after collecting the snapshot.
  if (!snapshot || withCurrentSource((source) => source.token) !== snapshot.token) throw copyChanged();

  return snapshot.files;
}

export function captureSkillDirectory(path: string) {
  const origin = dirname(path);
  const name = basename(path);

  const withCurrentSource = <T>(use: (source: LocalSource) => T) =>
    withSkillDirectory(origin, (parent) => {
      if (parent.entry(name)?.kind !== "directory") return undefined;

      if (!hasManifest(parent, name)) return undefined;

      const current = inspectSkillCopy(parent, name, path, inventoryBudget());

      if (current.kind !== "directory") throw copyChanged();

      return use({ parent, name, token: current.token });
    });

  const token = withCurrentSource((source) => source.token);

  return token ? () => validateSkillFiles(readSkillSnapshot(path, withCurrentSource, token)) : undefined;
}

/** Read a skill or its top-level link under a worker-discovered skill folder. Recheck the
 * original entry and target after reading. The import flow masks the returned files before validation. */
export function readLocalSkillFiles(
  path: string,
  roots: SkillRoots,
  { status, resolveLink }: { status?: EnvironmentSkillStatus; resolveLink?: (path: string) => string } = {},
) {
  const localName = basename(path);
  const targetId = status?.targetId ?? path;
  const origin = dirname(resolveLink && roots.has(path) ? path : requireSkillPath(path, roots));

  const withCurrentSource = <T>(use: (source: LocalSource) => T) =>
    withSkillDirectory(origin, (root) => {
      if (resolveLink && root.entry(localName)?.kind === "directory" && !hasManifest(root, localName))
        throw new Error("The skill needs a regular SKILL.md file.");
      const current = inspectSkillCopy(root, localName, targetId, inventoryBudget());

      if (status && current.token !== status.archiveToken) throw copyChanged();

      return current.kind === "link"
        ? withLocalSkillLink(root, localName, targetId, current.token, roots, use, resolveLink)
        : use({ parent: root, name: localName, token: current.token });
    });

  return readSkillSnapshot(targetId, withCurrentSource);
}

export function previewLocalSkillCopy(status: EnvironmentSkillStatus, roots: SkillRoots) {
  if (!roots.has(dirname(status.path)) || status.localName !== basename(status.path)) throw copyChanged();

  return validateSkillFiles(readLocalSkillFiles(status.path, roots, { status }));
}
