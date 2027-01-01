import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { styles } from "../../ui/theme";
import type { ui } from "@canopy/contracts";
import { Button } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { useWorkerOptions } from "../computers/worker-options";
import { finished, isPoolProject, useWorkerPools } from "../worker-pools/pools";

/**
 * One flat list across computers. Workspace IDs retain the selected worker's home.
 */
export function WorkerPickerSheet({
  visible,
  onClose,
  project,
  workers,
  value,
  onSelect,
  onPools,
}: {
  visible: boolean;
  onClose: () => void;
  project: ui.Project | undefined;
  workers: ui.Worker[];
  value: string | undefined;
  onSelect: (workspaceId: string, poolWorkspace?: ui.Workspace) => void;
  onPools: () => void;
}) {
  const options = useWorkerOptions();
  const { fontScale } = useWindowDimensions();
  const [order, setOrder] = useState<Map<string, number>>();

  const local = isPoolProject(project);
  const catalog = useWorkerPools(project, visible && local);

  const showPools =
    local &&
    catalog.supported &&
    (catalog.canRequest || catalog.leases.some((row) => !finished(row)) || !!catalog.snapshot.error);

  const rows = options(
    workers.filter(
      (worker) => project?.kind === "scratch" || project?.workspaces.some((w) => w.workerId === worker.id),
    ),
  ).map((option) => {
    const workspace =
      project?.workspaces.find((w) => w.workerId === option.value && w.id === value) ??
      project?.workspaces.find((w) => w.workerId === option.value);

    const lease = catalog.leases.find((row) => row.workerId === option.value);

    return {
      ...option,
      value: workspace?.id ?? option.value,
      descriptionMinHeight: Math.ceil(2 * styles.overlayMeta.lineHeight * fontScale),
      description: !workspace
        ? "Set up a folder for threads without a project."
        : lease?.state === "stopped"
          ? "Resume in worker pools."
          : option.description,
      disabled: !workspace || option.disabled || (!!lease && lease.state !== "ready"),
    };
  });

  // Sort online workers first on opening. Live changes must not move another worker under a finger.
  if (!visible && order) setOrder(undefined);

  if (visible && rows.some((row) => !order?.has(row.value))) {
    const next = new Map(order);

    for (const row of rows) {
      if (!next.has(row.value)) next.set(row.value, next.size);
    }

    setOrder(next);
  }

  if (order) rows.sort((a, b) => (order.get(a.value) ?? order.size) - (order.get(b.value) ?? order.size));

  return (
    <PickerSheet
      title="Computer"
      visible={visible}
      onClose={onClose}
      search={rows.length > 6 ? "Search computers" : undefined}
      value={value}
      onSelect={(id) => {
        const lease = catalog.leases.find((row) => row.workspaceId === id);
        onSelect(id, lease && project?.workspaces.find((w) => w.id === id && w.workerId === lease.workerId));
      }}
      footer={showPools && <Button title="Open worker pools" variant="text" reserveTouchTarget onPress={onPools} />}
      note={
        rows.length
          ? undefined
          : !project
            ? "Choose a project first."
            : project.kind === "scratch"
              ? "Connect a computer first."
              : "Add this project to a computer in Settings → Projects."
      }
      sections={[{ options: rows }]}
    />
  );
}
