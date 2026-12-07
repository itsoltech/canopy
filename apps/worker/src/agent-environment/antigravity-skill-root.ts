import { lstatSync, readlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";
import { environmentDigest } from "@canopy/domain/agent-environment";
import { skillName } from "@canopy/domain/skill-artifact";
import { instructionDirectory } from "./files.ts";
import { installedSkillDigest } from "./installed-manifest.ts";
import { readSkillTree } from "./skill-files.ts";
import type { ManagedSkill, SkillLedger } from "./skill-ledger.ts";

export interface AntigravitySkillRoot {
  /** Active device skills directory for Antigravity CLI. */
  readonly root: string;
  /** Former `<gemini>/antigravity-cli/skills` directory when migration to `<gemini>/config/skills` is confirmed. */
  readonly migratedFrom?: string;
}

function isRegularDirectory(path: string): boolean {
  try {
    instructionDirectory(path, false);
    const stat = lstatSync(path);

    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function isRegularFile(path: string): boolean {
  try {
    const stat = lstatSync(path);

    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function stripWindowsDrivePrefix(link: string): string {
  // Windows junctions often report \\?\C:\... or \??\C:\...; strip only local drive prefixes, never UNC paths.
  return /^(?:\\\\\?|\\\?\?)\\[A-Za-z]:[\\/]/.test(link) ? link.slice(4) : link;
}

function linksToMigratedRoot(legacy: string, migrated: string, platform: NodeJS.Platform): boolean {
  const raw = readlinkSync(legacy);

  if (!raw || raw.includes("\0")) return false;
  const link = platform === "win32" ? stripWindowsDrivePrefix(raw) : raw;
  const parts = link.split(platform === "win32" ? /[\\/]/ : "/").filter((part) => part && part !== ".");
  const firstName = parts.findIndex((part) => part !== "..");

  // Reject lexical '..' after a named segment, which could silently traverse a symlink.
  if (firstName < 0 || (isAbsolute(link) && firstName !== 0) || parts.slice(firstName).includes("..")) return false;
  const target = resolve(dirname(legacy), link);
  const expected = resolve(platform === "win32" ? stripWindowsDrivePrefix(migrated) : migrated);

  if (platform === "win32" && target.slice(parse(target).root.length).includes(":")) return false;

  return platform === "win32" ? target.toLowerCase() === expected.toLowerCase() : target === expected;
}

/** Sibling `~/.gemini/config` directory of the default `antigravity-cli` device home, when applicable. */
export function antigravityConfigHome(deviceHome: string): string | undefined {
  return basename(deviceHome) === "antigravity-cli" ? join(dirname(deviceHome), "config") : undefined;
}

/**
 * Antigravity CLI 1.5+ migrates `<gemini>/antigravity-cli/skills` to `<gemini>/config/skills` (creating
 * `<gemini>/config/.migrated`) and replaces the old path with a symlink to the sibling `config/skills`.
 * Detect that exact migration without following foreign symlinks; fail closed on ambiguity.
 */
export function antigravityDeviceSkillRoot(
  deviceHome: string,
  platform: NodeJS.Platform = process.platform,
): AntigravitySkillRoot {
  const legacy = join(deviceHome, "skills");
  const config = antigravityConfigHome(deviceHome);

  if (!config) return { root: legacy };
  const migrated = join(config, "skills");

  try {
    instructionDirectory(deviceHome, false);
  } catch {
    return { root: legacy };
  }

  let legacyStat;

  try {
    legacyStat = lstatSync(legacy);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") return { root: legacy };

    // Legacy path is absent: require credible migration evidence and a safe sibling config root.
    if (!isRegularDirectory(config) || !isRegularFile(join(config, ".migrated"))) return { root: legacy };

    try {
      instructionDirectory(migrated, false);
    } catch {
      return { root: legacy };
    }

    return { root: migrated, migratedFrom: legacy };
  }

  if (!legacyStat.isSymbolicLink()) return { root: legacy };

  try {
    if (!linksToMigratedRoot(legacy, migrated, platform) || !isRegularDirectory(config)) return { root: legacy };
    instructionDirectory(migrated, false);

    return { root: migrated, migratedFrom: legacy };
  } catch {
    return { root: legacy };
  }
}

/**
 * Transfer owned Antigravity device skill ledger entries after `agy` moved `<gemini>/antigravity-cli/skills`
 * to `<gemini>/config/skills`. Only relocates metadata when the destination matches the exact owned manifest.
 */
export function recoverAntigravitySkills(
  ledger: SkillLedger,
  migratedFrom: string,
  newRoot: string,
  platform: NodeJS.Platform = process.platform,
): void {
  if (ledger.problem || !isRegularDirectory(newRoot)) return;
  const entries = [...ledger.entries.values()];

  for (const entry of entries) {
    if (!eligibleAntigravityEntry(entry, migratedFrom)) continue;
    const name = basename(entry.path);

    if (!skillName(name)) continue;
    const path = join(newRoot, name);
    const targetId = environmentDigest(`skill:${path}`);

    if (ledger.entries.has(targetId)) continue;

    try {
      const tree = readSkillTree(path);

      if (
        tree.exists &&
        installedSkillDigest(tree.files, platform) === installedSkillDigest(entry.files, platform) &&
        tree.directories.every(
          (directory) =>
            entry.files.some((file) => file.path.startsWith(`${directory}/`)) ||
            (entry.localDirectories?.includes(directory) ?? false),
        )
      )
        ledger.relocate(entry.targetId, { ...entry, path, targetId });
    } catch {
      // Unknown, edited or unreadable destinations are left to normal reconciliation; never adopt them.
    }
  }
}

function eligibleAntigravityEntry(entry: ManagedSkill, migratedFrom: string): boolean {
  return (
    entry.harness === "antigravity" &&
    entry.scope === "device" &&
    entry.owned &&
    !entry.keptDesired &&
    !entry.keptObserved &&
    dirname(entry.path) === migratedFrom
  );
}
