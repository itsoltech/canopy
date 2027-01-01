import { useMemo, useEffect, useState, useSyncExternalStore } from "react";
import { useIsFocused } from "expo-router";
import { AgentTool, PermissionMode, type ui } from "@canopy/contracts";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { taskToolReady } from "@canopy/client-state/discovery/task-access";
import type { DraftExample } from "@canopy/client-state/discovery/catalog";
import { missingAccounts } from "@canopy/client-state/discovery/message-check";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import { modelSections } from "../models/catalog";
import { useSettingsResource } from "../settings/resource";

export const projectLabel = (project: ui.Project) => (project.kind === "scratch" ? "No project" : project.name);
export const requiresApproval = (task: DraftExample) => Boolean(task.tool || task.connector);

function compatible(worker: ui.Worker, tool: DraftExample["tool"]) {
  if (!tool) return true;

  return taskToolReady(worker, tool === "browser" ? AgentTool.BROWSER : AgentTool.DESKTOP);
}

function catalogSnapshot(computers: ui.Worker[], modelCatalog: ReturnType<typeof useSession>["modelCatalog"]) {
  let rows = computers.map((worker) => modelCatalog.peek(worker.id));

  return () => {
    if (rows.some((models, i) => models !== modelCatalog.peek(computers[i]?.id)))
      rows = computers.map((worker) => modelCatalog.peek(worker.id));

    return rows;
  };
}

// All cards share a single catalog request. Resubscribe on focus after returning from setup.
export function useAvailability(accounts = true) {
  const { workers, projects, loaded } = useOverview();
  const { modelCatalog } = useSession();
  const focused = useIsFocused();

  const access = useSettingsResource(
    "ListConnectors",
    (api, signal) => api.listConnectors({}, { signal }),
    focused && accounts,
  );

  const [checked, setChecked] = useState(false);

  const computers = useMemo(
    () => workers.filter((worker) => worker.online && !worker.revokedAt && !worker.nodeId),
    [workers],
  );

  const snapshots = useMemo(() => catalogSnapshot(computers, modelCatalog), [computers, modelCatalog]);
  const profiles = useSyncExternalStore(modelCatalog.subscribe, snapshots);

  useEffect(() => {
    if (!focused || !loaded) return;
    let current = true;
    void modelCatalog.loadAll(computers.map((worker) => worker.id)).then(() => {
      if (current) setChecked(true);
    });

    return () => {
      current = false;
    };
  }, [computers, focused, loaded, modelCatalog]);

  const places = useMemo(
    () => projects.filter((p) => !p.archivedAt && !p.nodeId && (p.kind === "scratch" || p.kind === "project")),
    [projects],
  );

  const agents = useMemo(() => {
    const agentsByWorker = new Map(
      computers.map((worker, index) => [
        worker.id,
        { worker, models: modelSections(worker, profiles[index] ?? []).flatMap((s) => s.choices) },
      ]),
    );

    return places.flatMap((project) =>
      project.workspaces.flatMap((workspace) => {
        if ((workspace.homeProjectId || workspace.projectId) !== project.id) return [];
        const row = agentsByWorker.get(workspace.workerId);

        if (!row) return [];

        return [{ ...row, project, workspace }];
      }),
    );
  }, [places, computers, profiles]);

  function options(askFirst: boolean, tool?: DraftExample["tool"]) {
    const mode = askFirst ? PermissionMode.ASK : PermissionMode.READ_ONLY;

    return agents.flatMap(({ worker, models, project, workspace }) =>
      compatible(worker, tool)
        ? models
            .filter((m) => supportsThreadPermission(m.provider, mode))
            .map((model) => ({ worker, model, project, workspace }))
        : [],
    );
  }

  function ready(task: DraftExample, projectId?: string) {
    return options(requiresApproval(task), task.tool).some(({ project }) => {
      if (task.connector)
        return (
          (!projectId || project.id === projectId) &&
          !!access.data &&
          !missingAccounts(task.connector, project, access.data.accounts).length
        );

      if (task.project) return project.kind === "project" && (!projectId || project.id === projectId);

      return project.kind === "scratch";
    });
  }

  return { computers, places, access, agents, options, ready, checked };
}

export function usePlacement(
  data: ReturnType<typeof useAvailability>,
  source: string,
  projectId?: string,
  projectRequired = false,
  tool?: DraftExample["tool"],
) {
  const [picked, setPicked] = useState("");
  const [workerId, setWorkerId] = useState("");
  const places = data.places.filter((p) => source || p.kind === (projectRequired ? "project" : "scratch"));
  const choices = places.map((p) => ({ value: p.id, label: projectLabel(p) }));
  const missing = (p: ui.Project) => missingAccounts(source, p, data.access.data?.accounts ?? []);
  const allowed = places.filter((p) => !missing(p).length);
  const preferred = picked || (projectRequired || source ? projectId : "");

  const project = preferred
    ? places.find((p) => p.id === preferred)
    : allowed.length === 1
      ? allowed[0]
      : (places.find((p) => p.kind === "scratch") ?? places[0]);

  const runs = data.options(Boolean(tool || source), tool).filter((item) => item.project === project);
  const workers = Array.from(new Map(runs.map((run) => [run.worker.id, run.worker])).values());
  const run = workerId ? runs.find((r) => r.worker.id === workerId) : runs[0];

  return {
    project,
    choices,
    run,
    runs,
    workers,
    missing: project ? missing(project) : [],
    setWorkerId,
    select: (value: string) => {
      setPicked(value);
      setWorkerId("");
    },
  };
}
