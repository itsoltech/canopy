import { useCallback, useState, type SetStateAction } from "react";
import { equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { sameItems } from "@canopy/domain/same-items";
import { upsertLinkedRows } from "@canopy/client-state/linked-snapshot";

// Linked snapshots can be followed by the same individual rows. Keep the
// overview context stable for both repeated snapshots and single reports.
export function useOverviewRows<T>(same: (before: T, after: T) => boolean) {
  const [rows, setRows] = useState<T[]>([]);

  const update = useCallback(
    (change: SetStateAction<T[]>) => {
      setRows((current) => {
        const next = Array.isArray(change) ? change : change(current);

        return sameItems(current, next, (a, b) => a === b || same(a, b)) ? current : next;
      });
    },
    [same],
  );

  return [rows, update] as const;
}

// Availability uses status and statusSinceMs. Settings reads lastSeenMs from GetComputers.
export const sameComputer = (before: ui.LinkedComputer, after: ui.LinkedComputer) =>
  equals(ui.LinkedComputerSchema, before, { ...after, lastSeenMs: before.lastSeenMs });

// A linked worker can appear offline when its computer goes away, exposing its last seen time.
export const sameWorker = (before: ui.Worker, after: ui.Worker) =>
  equals(ui.WorkerSchema, before, after.online && !after.nodeId ? { ...after, lastSeenAt: before.lastSeenAt } : after);

export const sameProject = (before: ui.Project, after: ui.Project) => equals(ui.ProjectSchema, before, after);

export function upsertComputer(rows: ui.LinkedComputer[], value: ui.LinkedComputer) {
  const index = rows.findIndex((row) => row.nodeId === value.nodeId);

  if (index < 0) return [...rows, value];
  const next = rows.slice();
  next[index] = value;

  return next;
}

export function upsertProject(rows: ui.Project[], value: ui.Project) {
  return upsertLinkedRows(rows, [{ ...value, workspaces: upsertLinkedRows([], value.workspaces) }]);
}
