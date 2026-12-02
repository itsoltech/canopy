import type { PluginRepositorySource } from "@canopy/domain/plugin-package";
import { PluginImportError, type PluginPackage } from "./package.ts";
import { storageCanFit, type StoredPackage, type StoredProfile } from "./storage.ts";

export function matchesRepositorySource(source: PluginRepositorySource | undefined, expected: PluginRepositorySource) {
  return (
    source?.url === expected.url && source.repositoryId === expected.repositoryId && source.commit === expected.commit
  );
}

export function stagePluginPackage(
  profile: StoredProfile,
  plugin: PluginPackage,
  archive: Blob,
  filename: string,
  repository?: PluginRepositorySource,
  needsReview = false,
): readonly StoredPackage[] {
  const id = plugin.manifest.id;
  const { digest } = plugin;
  const existing = profile.packages.find((item) => item.digest === digest);

  if (existing) {
    if (!repository) return profile.packages;

    if (
      existing.repository &&
      (existing.repository.url !== repository.url || existing.repository.repositoryId !== repository.repositoryId)
    ) {
      throw new PluginImportError(
        "This package is already linked to a different repository. Review the saved package.",
      );
    }

    if (needsReview && existing.approvedAt !== null) {
      throw new PluginImportError("This version is already approved. Check for updates from the approved version.");
    }

    if (matchesRepositorySource(existing.repository, repository)) return profile.packages;

    return profile.packages.map((item) => (item === existing ? { ...item, repository } : item));
  }

  if (!storageCanFit(profile, archive)) {
    throw new PluginImportError(
      repository
        ? "Plugin storage is full. Remove an imported package, then try again."
        : "Plugin storage is full. Remove an imported package, then import this ZIP again.",
    );
  }

  const item = { id, digest, filename: visibleFilename(filename), archive: archive.slice(), approvedAt: null };

  return [...profile.packages, repository ? { ...item, repository } : item];
}

function visibleFilename(value: string) {
  // oxlint-disable-next-line no-control-regex -- Local filenames can contain invisible controls and bidi overrides.
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, "").slice(0, 240);
}
