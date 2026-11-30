import { useEffect, useRef, useState } from "react";
import type { ui } from "@canopy/contracts";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";

/** Project registration is independent of the import run and its thread selection. */
export function useImportProjects(scan: ui.ScanImportResponse) {
  const { client, online, queries } = useSession();
  const { projects, workers } = useOverview();
  const [chosen, setChosen] = useState(new Set<string>());
  const [saved, setSaved] = useState(new Map<string, string>());
  const [failed, setFailed] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController>(undefined);
  useEffect(() => () => active.current?.abort(), [client]);

  const existing = new Map(
    projects
      .filter((p) => !p.nodeId && p.kind !== "scratch")
      .flatMap((p) =>
        p.workspaces.filter((w) => w.workerId === scan.workerId).map((w) => [w.rootPath, p.name] as const),
      ),
  );

  const excluded = scan.projects.filter((p) => !saved.has(p.directory) && !existing.has(p.directory));
  const available = excluded.filter((p) => p.available);
  const selected = available.filter((p) => chosen.has(p.directory));
  const disabled = !online || !workers.some((w) => w.id === scan.workerId && w.online);

  function toggle(directory: string, checked: boolean) {
    setChosen((previous) => {
      const next = new Set(previous);

      if (checked) next.add(directory);
      else next.delete(directory);

      return next;
    });
  }

  async function add() {
    if (!client || disabled || active.current || !selected.length) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    let changed = false;

    try {
      for (const project of selected) {
        if (request.signal.aborted) break;

        try {
          const result = await client.api.addProject(
            {
              workerId: scan.workerId,
              source: { case: "directoryPath", value: project.directory },
              displayName: project.name,
            },
            { signal: request.signal, timeoutMs: 30_000 },
          );

          changed = true;

          if (request.signal.aborted) break;
          const target = result.attached ? result.project?.name : undefined;
          setSaved((previous) => new Map(previous).set(project.directory, target ? `Added to “${target}”` : "Added"));
          toggle(project.directory, false);
        } catch {
          if (!request.signal.aborted) setFailed((previous) => new Set(previous).add(project.directory));
        }
      }
    } finally {
      if (changed) {
        queries.invalidate(
          (key) => key.startsWith(`import-candidates:${scan.scanId}:`) || key === `import-library:${scan.scanId}`,
        );
      }

      active.current = undefined;
      setBusy(false);
    }
  }

  return {
    existing,
    saved,
    failed,
    chosen,
    busy,
    disabled,
    toggle,
    add,
    count: selected.length,
    allSelected: available.length > 0 && selected.length === available.length,
    available: available.length,
    hasFailures: available.some((p) => failed.has(p.directory)),
    excludedDirectories: excluded.map((p) => p.directory).filter(Boolean),
    selectAll: (checked: boolean) => setChosen(new Set(checked ? available.map((p) => p.directory) : [])),
  };
}
