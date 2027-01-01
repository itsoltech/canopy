import type { ui } from "@canopy/contracts";
import { coreState } from "./core-context.ts";
import { coreRun } from "./core-broadcast.ts";
import type { GatewayCore } from "./core.ts";

export const ORIGIN_CACHE_MS = 5 * 60_000;
const CACHE_LIMIT = 500;

export function cacheWorkspaceOrigin(core: GatewayCore, workspace: ui.Workspace, origin: Promise<string | undefined>) {
  const cache = core[coreState].workspaceOrigins;
  const entry = { rootPath: workspace.rootPath, at: Date.now(), origin };
  cache.delete(workspace.id);
  cache.set(workspace.id, entry);

  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value ?? "");

  return entry;
}

/** A worker status report can also discover an origin change after a cached probe expires. */
export function workspaceOriginsDue(core: GatewayCore): boolean {
  const { workspaceOrigins: cache, replayOriginProjects } = core[coreState];

  // At capacity some live workspaces may already have been evicted.
  if (replayOriginProjects || cache.size >= CACHE_LIMIT) return true;
  const now = Date.now();

  for (const entry of cache.values()) if (now - entry.at >= ORIGIN_CACHE_MS) return true;

  return false;
}

/** Owner-scoped workspace records only. Cached metadata survives offline workers and gateway restarts. */
export async function decorateOrigins(
  core: GatewayCore,
  projects: readonly ui.Project[],
  changed?: (projectId: string) => void,
): Promise<void> {
  const cache = core[coreState].workspaceOrigins;
  const workspaces = projects.filter((project) => project.kind !== "scratch").flatMap((project) => project.workspaces);
  // A miss near the front must not evict each subsequent hit during a sweep of more than 500 workspaces.
  const before = cache.size + workspaces.length > CACHE_LIMIT ? new Map(cache) : cache;
  const probes = new Map<string, Promise<string | undefined>>();
  await Promise.all(
    workspaces.map(async (workspace) => {
      const connection = core.link.connections.get(workspace.workerId);

      if (!connection?.isOpen || !connection.hello.capabilities.includes("workspace_origin")) return;
      let cached = before.get(workspace.id);

      if (!cached || cached.rootPath !== workspace.rootPath || Date.now() - cached.at >= ORIGIN_CACHE_MS) {
        // A checkout can belong to several projects. Only share the current scan, never a clone URL.
        const key = `${workspace.workerId}:${workspace.rootPath}`;
        let probe = probes.get(key);

        if (!probe) {
          probe = connection
            .sendCommand({ case: "readWorkspaceOrigin", value: { repoPath: workspace.rootPath } }, 2_500)
            .then((result) => (result.ok ? result.workspaceOrigin : undefined))
            // Retain the stored origin when the worker cannot confirm a replacement.
            .catch(() => undefined);
          probes.set(key, probe);
        }

        cached = cacheWorkspaceOrigin(core, workspace, probe);
      }

      const origin = await cached.origin;

      if (origin === undefined || origin === workspace.gitOrigin) return;
      await coreRun(core, (store) => store.setWorkspaceOrigin(core[coreState].options.userId, workspace, origin));
      workspace.gitOrigin = origin;
      changed?.(workspace.projectId);
    }),
  );
}
