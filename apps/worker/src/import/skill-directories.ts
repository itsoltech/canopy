import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { ImportRootPath } from "./source-key.ts";

export interface LibraryRoot extends ImportRootPath {
  readonly kind: "home" | "agents" | "account" | "gemini";
}

export interface SkillFolder {
  readonly origin: string;
  readonly path: string;
  readonly identity: string;
}

// Only the final component of a CLI's configured skills location can introduce a new target.
function skillFolder(origin: string): SkillFolder | undefined {
  try {
    if (relative(dirname(origin), realpathSync(dirname(origin)))) return undefined;
    const entry = lstatSync(origin);

    if (entry.isDirectory()) return { origin, path: origin, identity: "" };

    if (!entry.isSymbolicLink()) return undefined;
    const path = realpathSync(origin);
    const stat = lstatSync(path, { bigint: true });

    if (stat.isDirectory() && basename(path)) return { origin, path, identity: `${stat.dev}:${stat.ino}` };
  } catch {
    // Missing folders, dangling links and cycles have no skills to enumerate.
  }

  return undefined;
}

/** Logical and physical skill directories, including CLI homes outside the current scan filter. */
export function librarySkillDirectories(roots: readonly LibraryRoot[]) {
  const folders = new Map<string, SkillFolder>();

  const add = (origin: string) => {
    const folder = skillFolder(origin);

    if (!folder) return;
    folders.set(origin, folder);

    if (!folders.has(folder.path)) folders.set(folder.path, folder);
  };

  for (const root of roots) {
    if (root.kind === "account" || root.agentCli === "t3") continue;
    add(join(root.path, "skills"));

    if (root.kind === "gemini") add(join(root.path, "config/skills"));
  }

  return folders;
}

export type SkillDirectories = ReadonlyMap<string, SkillFolder>;

/** Translate only the known prefix of a skill link. The descriptor reader checks every remaining component. */
export function resolveSkillLink(path: string, folders: SkillDirectories, used: Set<SkillFolder>): string {
  let prefix = dirname(path);

  while (prefix !== dirname(prefix)) {
    const folder =
      folders.get(prefix) ??
      (process.platform === "win32" ? [...folders].find(([known]) => !relative(known, prefix))?.[1] : undefined);

    if (folder) {
      used.add(folder);

      return join(folder.path, relative(prefix, path));
    }

    prefix = dirname(prefix);
  }

  throw new Error("A linked skill must point to a folder inside a known device skill directory.");
}

/** Bind an externally rooted read to the directories which authorized it. Recheck their links after reading. */
export function skillFolderBinding(used: Set<SkillFolder>, expected?: string): string {
  const targets: string[] = [];

  for (const folder of used) {
    if (!folder.identity) continue;
    const now = skillFolder(folder.origin);

    if (now?.path !== folder.path || now.identity !== folder.identity)
      throw new Error("The skill directory changed. Scan again.");

    targets.push(JSON.stringify([folder.origin, folder.path, folder.identity]));
  }

  const binding = targets.length ? createHash("sha256").update(JSON.stringify(targets.sort())).digest("hex") : "";

  if (expected !== undefined && binding !== expected)
    throw new Error("The skill directory changed since the scan. Scan again.");

  return binding;
}
