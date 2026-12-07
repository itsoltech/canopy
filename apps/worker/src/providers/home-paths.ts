import { lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { instructionDirectory } from "../agent-environment/files.ts";

export function expandHomePath(path: string, userHome = homedir()): string | undefined {
  if (path === "~") return resolve(userHome);

  if (path.startsWith("~/") || path.startsWith("~\\")) return resolve(userHome, ...path.slice(2).split(/[\\/]/));

  return undefined;
}

/** Resolve symbolic links while retaining the name of the final directory entry. */
export function resolveLoginPath(path: string): string {
  let entry = path;

  for (let depth = 0; depth < 40; depth++) {
    const parent = realpathSync(dirname(entry));
    entry = join(parent, basename(entry));

    // On macOS Bun's realpath on a file can return a different hard link to the same inode.
    if (!lstatSync(entry).isSymbolicLink()) return entry;
    entry = resolve(parent, readlinkSync(entry));
  }

  throw new Error("Too many symbolic links in the provider login path.");
}

/** Resolve existing ancestors too, so aliases remain comparable before a home exists. */
export function canonicalHome(path: string): string {
  const absolute = resolve(path);

  try {
    return realpathSync(absolute);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    const parent = dirname(absolute);

    if (parent === absolute) throw error;

    return join(canonicalHome(parent), basename(absolute));
  }
}

export function providerHomeProblem(
  path: string,
  loginSource: string,
  protectedDeviceHome = loginSource,
): string | undefined {
  try {
    const target = canonicalHome(path);

    if (!relative(target, canonicalHome(loginSource)) || !relative(target, canonicalHome(protectedDeviceHome)))
      return "The shadow home is also the device CLI home. Choose a separate shadow home to keep the device login unchanged.";
  } catch {
    return "Cannot inspect the provider home. Check its path and directory permissions.";
  }

  return undefined;
}

export function pathsOverlap(first: string, second: string) {
  const nested = (path: string) => path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);

  return nested(relative(first, second)) || nested(relative(second, first));
}

/** Check overlap even when a protected path is configured for a different, unavailable instance. */
function homeOverlapProblem(privateHome: string, protectedHomes: readonly string[], label: string): string | undefined {
  try {
    const target = canonicalHome(privateHome);

    for (const source of new Set(protectedHomes)) {
      const root = canonicalHome(source);

      if (pathsOverlap(target, root))
        return `Choose separate ${label} CLI and private home directories outside each other.`;
    }
  } catch {
    return "Cannot inspect the provider home. Check its path and directory permissions.";
  }

  return undefined;
}

export const codexHomeOverlapProblem = (privateHome: string, protectedHomes: readonly string[]) =>
  homeOverlapProblem(privateHome, protectedHomes, "Codex");

export function antigravityHomeProblem(privateHome: string, deviceCliHome: string): string | undefined {
  const protectedHomes =
    basename(deviceCliHome) === "antigravity-cli"
      ? [deviceCliHome, join(dirname(deviceCliHome), "config")]
      : [deviceCliHome];

  const overlap = homeOverlapProblem(privateHome, protectedHomes, "Antigravity");

  if (overlap) return overlap;

  try {
    // Use the same check as managed skill writes. Existing aliases in any component must be rejected at validation too.
    instructionDirectory(join(privateHome, "skills"), false);
  } catch {
    return "Choose an absolute Antigravity private home with readable directories and no symlinks.";
  }

  return undefined;
}

/** Both the native CLI and the worker manage files below their respective roots. */
export function codexCliHomeProblem(privateHome: string, cliHome: string, deviceHome: string): string | undefined {
  const problem = codexHomeOverlapProblem(privateHome, [cliHome, deviceHome]);

  if (problem) return problem;

  try {
    const source = statSync(cliHome, { throwIfNoEntry: false });

    if (source && !source.isDirectory()) return "The Codex CLI home must be a directory.";
  } catch {
    return "Cannot inspect the provider home. Check its path and directory permissions.";
  }

  return undefined;
}
