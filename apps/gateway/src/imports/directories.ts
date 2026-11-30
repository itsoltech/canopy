import type { KnownSourceRow } from "./store.ts";
import type { ImportScan } from "@canopy/contracts";
import { InvalidError } from "../core/core-context.ts";
import { isAbsolutePath, pathStyle } from "../store/paths.ts";

/** Preserve the owner's spelling. The worker expands ~ and identifies real directories. */
export function importDirectoryPaths(input: readonly string[], os: string): string[] {
  const paths = [...new Set(input.map((path) => path.trim()))];

  if (paths.length > 64) throw new InvalidError("Use up to 64 additional Claude directories per worker.");

  for (const path of paths)
    if (
      !path ||
      path.length > 1024 ||
      /[\0\r\n]/.test(path) ||
      !(path === "~" || /^~[\\/]/.test(path) || isAbsolutePath(path, pathStyle(os, path)))
    )
      throw new InvalidError("Enter an absolute directory on the worker or a path starting with ~/.");

  return paths;
}

/** Show the chosen source when Claude items come from multiple readable directories. */
export function claudeSourceDirectories(scan: ImportScan): ReadonlyMap<string, string> {
  const roots = scan.roots.filter((root) => root.id && root.agentCli === "claude");

  return new Map(roots.length > 1 ? roots.map((root) => [root.id, root.path]) : []);
}

/** Native Claude copies share one session ID namespace; keep independent histories with a colliding ID. */
export function duplicateClaudeSessions(scan: ImportScan, imports: readonly KnownSourceRow[]): ReadonlySet<string> {
  const roots = new Map<string, string>();
  const duplicates = new Set<string>();

  function record(id: string, root: string) {
    const previous = roots.get(id);

    if (previous && previous !== root) duplicates.add(id);
    else roots.set(id, root);
  }

  for (const thread of scan.threads) if (thread.agentCli === "claude") record(thread.nativeId, thread.rootId);

  for (const row of imports) if (row.agent_cli === "claude") record(row.native_id, row.root_id);

  return duplicates;
}
