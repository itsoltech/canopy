import { create } from "@bufbuild/protobuf";
import {
  EnvironmentSkillStatusSchema,
  type EnvironmentResolution,
  type EnvironmentSkillStatus,
  type SkillArtifact,
  type SkillFile,
} from "@canopy/contracts";
import { skillManifestDigest, validateSkillFiles } from "@canopy/domain/skill-artifact";
import { readSkillTree } from "./skill-files.ts";
import { recoverSkillSwap, swapSkillTree } from "./skill-transaction.ts";
import type { SkillLedger, ManagedSkill } from "./skill-ledger.ts";
import type { SkillTarget } from "./skill-targets.ts";
import { isClaudeCacheMarker } from "./claude-cache.ts";
import { assertCodexPluginSlot } from "./codex-plugin-cache.ts";
import { installedSkillDigest } from "./installed-manifest.ts";

function classifyFiles(files: SkillFile[], previous: ManagedSkill | undefined, claudeCache: boolean) {
  const paths = new Set(previous?.files.map((file) => file.path));
  const managed: SkillFile[] = [];
  const markers: SkillFile[] = [];
  const extras: SkillFile[] = [];

  for (const file of files) {
    const owned = paths.has(file.path);

    if (owned) managed.push(file);

    // Active Claude sessions keep per-process files in the cache liveness directory.
    if (claudeCache && isClaudeCacheMarker(file.path)) markers.push(file);
    else if (!owned) extras.push(file);
  }

  return { managed, markers, extras };
}

function installationEntry(
  base: ManagedSkill,
  artifact: SkillArtifact | undefined,
  localDirectories: string[],
  strict: boolean,
): ManagedSkill | undefined {
  // Keep plugin removal discoverable until transaction cleanup and directory retirement finish.
  if (!artifact) return strict ? { ...base, owned: true, checksum: skillManifestDigest([]), files: [] } : undefined;

  return {
    ...base,
    owned: true,
    checksum: artifact.checksum,
    files: artifact.files.map((file) => ({ path: file.path, checksum: file.checksum, executable: file.executable })),
    ...(localDirectories.length && { localDirectories }),
  };
}

export function reconcileSkill(
  target: SkillTarget,
  ledger: SkillLedger,
  resolution?: EnvironmentResolution,
  strict = false,
  platform: NodeJS.Platform = process.platform,
) {
  const artifact = target.desired?.artifact;

  const status = create(EnvironmentSkillStatusSchema, {
    targetId: target.targetId,
    skillId: target.skillId,
    harness: target.harness,
    path: target.path,
    scope: target.scope,
    status: "error",
    desiredChecksum: artifact?.checksum ?? "",
    version: target.desired?.version ?? 0n,
  });

  try {
    if (target.problem || ledger.problem) throw new Error(target.problem || ledger.problem);
    recoverSkillSwap(target.path, target.targetId, ledger);
    const previous = ledger.entries.get(target.targetId);
    const owned = previous?.owned && previous.skillId === target.skillId;
    status.owned = Boolean(owned);

    const current =
      strict && target.harness === "codex" && target.desired
        ? assertCodexPluginSlot(target.path, artifact?.files)
        : readSkillTree(target.path, artifact?.files);

    status.observedChecksum = current.checksum;

    const { managed, markers, extras } = classifyFiles(
      current.files,
      owned ? previous : undefined,
      strict && target.harness === "claude",
    );

    const installed =
      platform === "win32" && current.files.some((file) => file.executable)
        ? installedSkillDigest(current.files, platform)
        : current.manifestChecksum;

    const managedDigest = managed.length === current.files.length ? installed : installedSkillDigest(managed, platform);

    const changed =
      owned &&
      (managedDigest !== (platform === "win32" ? installedSkillDigest(previous.files, platform) : previous.checksum) ||
        (strict && artifact !== undefined && extras.length > 0));

    const conflict = Boolean((current.exists && !owned) || changed || (owned && !current.exists && artifact));

    const force =
      resolution?.observedChecksum === current.checksum && resolution.desiredChecksum === status.desiredChecksum;

    const kept = previous?.keptDesired === status.desiredChecksum && previous.keptObserved === current.checksum;

    const base: ManagedSkill = {
      targetId: target.targetId,
      skillId: target.skillId,
      path: target.path,
      harness: target.harness,
      scope: target.scope,
      owned: Boolean(owned),
      checksum: previous?.checksum ?? "",
      files: previous?.files ?? [],
    };

    if (
      (kept && !(force && resolution?.action === "overwrite")) ||
      (conflict && force && resolution?.action === "keep")
    ) {
      ledger.commit(target.targetId, {
        ...base,
        ...(previous?.localDirectories && { localDirectories: previous.localDirectories }),
        keptDesired: status.desiredChecksum,
        keptObserved: current.checksum,
      });
      status.status = "kept";
    } else if (conflict && !(force && resolution?.action === "overwrite" && owned)) {
      status.status = "drift";
    } else {
      if (!artifact && !owned) {
        ledger.commit(target.targetId, undefined);
        status.status = "removed";

        return status;
      }

      const next = artifact?.files ?? [];

      // Never replace a user-added file, including when a new version introduces the same path.
      if (conflictsWithExtras(extras, next))
        throw new Error("A new skill version conflicts with user-owned files. Move those files before syncing.");

      const files = [...next, ...extras, ...markers];

      const { directories, localDirectories } = installationDirectories(
        current.directories,
        owned ? previous : undefined,
        next,
        files,
        strict,
      );

      const entry = installationEntry(base, artifact, localDirectories, strict);

      if (strict && artifact && extras.length)
        throw new Error("Move user-added plugin files before enabling it. Additional components are not approved.");

      const keepRoot = Boolean(artifact || files.length || directories.size || (strict && current.exists));

      const desiredDigest =
        artifact && !extras.length && !markers.length && platform !== "win32"
          ? artifact.checksum
          : installedSkillDigest(files, platform);

      const same =
        current.exists === keepRoot && directories.size === current.directories.length && installed === desiredDigest;

      let wroteManifest = false;

      if (same) wroteManifest = ledger.commit(target.targetId, entry);
      else swapSkillTree(target.path, current, files, ledger, entry, target.targetId, [...directories]);

      if (!same || wroteManifest) status.observedChecksum = readSkillTree(target.path).checksum;
      status.status = artifact ? "applied" : "removed";
      status.owned = Boolean(artifact);
      status.detail = artifact
        ? "Synced. New harness sessions can use this skill."
        : "Only Canopy-installed files were removed. User-owned files were preserved.";

      return status;
    }

    describeSkillConflict(status, managed, artifact, kept);
  } catch (error) {
    status.detail = error instanceof Error ? error.message : "Couldn't reconcile this skill. Check its permissions.";
  }

  return status;
}

function describeSkillConflict(
  status: EnvironmentSkillStatus,
  managed: SkillFile[],
  artifact: SkillArtifact | undefined,
  kept: boolean,
) {
  // Only owned paths leave the worker. Unknown local skills and additional files stay private.
  status.managedFiles = managed;
  status.desiredFiles = artifact?.files ?? [];

  if (!status.owned) {
    status.detail = "This folder belongs to you. Canopy will not take it over. Rename the skill or move your folder.";

    return;
  }

  try {
    status.importable = validateSkillFiles(managed).name === artifact?.name;
  } catch {
    status.importable = false;
  }

  status.detail = kept
    ? "Local skill files are preserved until the library or folder changes."
    : "The installed skill was edited locally. Compare its owned files and choose a version.";
}

function parentDirectories(paths: readonly string[]): Set<string> {
  const directories = new Set<string>();

  for (const path of paths) {
    for (let end = path.indexOf("/"); end !== -1; end = path.indexOf("/", end + 1)) {
      directories.add(path.slice(0, end));
    }
  }

  return directories;
}

function installationDirectories(
  current: readonly string[],
  previous: ManagedSkill | undefined,
  next: readonly SkillFile[],
  files: readonly SkillFile[],
  strict: boolean,
) {
  const owned = parentDirectories(previous?.files.map((file) => file.path) ?? []);

  for (const path of previous?.localDirectories ?? []) owned.delete(path);
  const local = current.filter((path) => !owned.has(path));
  const nextParents = parentDirectories(next.map((file) => file.path));
  // A version may start using a directory the user created. Keep its origin across later versions.
  const localDirectories = local.filter((path) => nextParents.has(path));
  // Active plugins also retain cache directories such as Claude's empty .in_use marker.
  const keep = strict && next.length ? current : local;
  const directories = parentDirectories(keep.map((path) => `${path}/`));
  const nextPaths = new Set(next.map((file) => file.path.toLowerCase()));

  for (const path of directories)
    if (nextPaths.has(path.toLowerCase()))
      throw new Error("A local directory blocks a file in this version. Move the directory and sync again.");

  for (const path of parentDirectories(files.map((file) => file.path))) directories.add(path);

  return { directories, localDirectories };
}

function conflictsWithExtras(extras: readonly SkillFile[], next: readonly SkillFile[]): boolean {
  return extras.some((file) =>
    next.some((candidate) => {
      const local = file.path.toLowerCase();
      const desired = candidate.path.toLowerCase();

      return desired === local || desired.startsWith(`${local}/`) || local.startsWith(`${desired}/`);
    }),
  );
}
