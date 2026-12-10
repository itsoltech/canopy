import type { PluginRepositorySource } from "@canopy/domain/plugin-package";
import { readPluginPackage, type PluginPackage } from "./package.ts";
import type { StoredProfile } from "./storage.ts";

export interface PluginInstallation {
  readonly id: string;
  readonly digest: string;
  readonly filename: string;
  readonly enabled: boolean;
  readonly package: PluginPackage | undefined;
  readonly repository?: PluginRepositorySource;
}

export type PluginApprovals = Map<string, { revision: number; package: PluginPackage }>;

export async function loadPluginInventory(
  profile: StoredProfile,
  cache: Map<string, PluginPackage>,
  previous: PluginApprovals,
  isCurrent: () => boolean,
) {
  const persisted = new Set(profile.packages.map((item) => item.digest));

  for (const digest of cache.keys()) {
    if (!persisted.has(digest)) cache.delete(digest);
  }

  const all: PluginInstallation[] = [];
  const approvals: PluginApprovals = new Map();

  for (const { id, digest, filename, approvedAt, archive, repository } of profile.packages) {
    let plugin = cache.get(digest);

    if (!plugin) plugin = await readPluginPackage(archive, digest).catch(() => undefined);

    if (!isCurrent()) return undefined;

    if (plugin?.manifest.id !== id) plugin = undefined;

    if (plugin) cache.set(digest, plugin);
    const item = { id, digest, filename, enabled: approvedAt !== null, package: plugin };
    all.push(repository ? { ...item, repository: Object.freeze(repository) } : item);

    if (plugin && approvedAt !== null) {
      // Reapproval of a ZIP must never reauthorize in-flight work from an earlier approval.
      const current = previous.get(digest);

      approvals.set(
        digest,
        current?.revision === approvedAt ? current : { revision: approvedAt, package: Object.freeze({ ...plugin }) },
      );
    }
  }

  return { all, approvals };
}
