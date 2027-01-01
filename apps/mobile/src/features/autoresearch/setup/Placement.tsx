import { useMemo, useState } from "react";
import { View } from "react-native";
import type { PermissionMode, ui } from "@canopy/contracts";
import { researchThreadMode } from "@canopy/ui/autoresearch-plans";
import { useAppearance } from "../../../state/appearance";
import { useOverview } from "../../../state/overview";
import { useSharedQuery } from "../../../state/queries";
import { useSession } from "../../../state/session";
import { Button, Notice } from "../../../ui/components";
import { ChoiceField, ProjectField } from "../../automations/fields/ChoiceField";
import { isPoolProject, usePoolAccess, useWorkerPools, type PoolCatalog } from "../../worker-pools/pools";
import { WorkerPoolSheet } from "../../worker-pools/WorkerPoolSheet";
import { AgentField, useResearchModels } from "./AgentField";
import { selectWorkspace, type RunDraft } from "./config";
import { RunField, type Controls } from "./RunField";

function localPlaces(project: ui.Project | undefined, workers: ui.Worker[]) {
  if (!project) return [];
  const local = new Map<string, ui.Worker>();

  for (const worker of workers) {
    if (!worker.nodeId && worker.owned && !worker.revokedAt) local.set(worker.id, worker);
  }

  return project.workspaces.flatMap((workspace) => {
    const worker = local.get(workspace.workerId);

    return worker && workspace.projectId === project.id ? [{ worker, workspace }] : [];
  });
}

function workerProblem(worker: ui.Worker, scratch: boolean, isRepo?: boolean) {
  if (!worker.online) return "This worker is offline. Reconnect it or choose another worker.";

  if (!scratch && !worker.worktrees) return "Choose a worker that supports Git worktrees.";

  if (!scratch && isRepo === false) return "Choose a workspace that uses Git.";
}

function fleetIssue(
  fleet: RunDraft["fleet"],
  primary: ui.Worker | undefined,
  places: ReturnType<typeof localPlaces>,
  catalog: PoolCatalog,
) {
  const selected = new Set([primary?.id]);

  for (const id of fleet.workspaceIds) {
    const worker = places.find(({ workspace }) => workspace.id === id)?.worker;

    if (!worker) return "Remove the unavailable worker or choose another workspace.";

    if (selected.has(worker.id)) return "Choose only one workspace per worker.";

    if (!worker.online || !worker.fullAccess) return "Choose online workers that allow Full access.";
    selected.add(worker.id);
  }

  if (
    (fleet.poolId || fleet.dataPaths.trim() || fleet.outputPaths.trim() || fleet.reuse.length) &&
    catalog.leases.some((lease) => lease.workerId === primary?.id)
  )
    return "Choose a permanent primary worker to share files or request pool workers.";

  if (!fleet.poolId) return;

  if (primary && !primary.workspaceCopy)
    return "To request pool workers, choose a primary worker that can copy the workspace.";

  if (catalog.snapshot.error) return "Canopy couldn’t check the worker pool. Reload the pools or remove the selection.";

  if (!catalog.snapshot.data) return;

  const pool = catalog.pools.find((item) => item.id === fleet.poolId && item.policy?.enabled);

  if (!pool) return "Check the worker pools for this project or remove the selected pool.";

  if (pool.policy && Number(fleet.count) > pool.policy.maxRunning)
    return "The worker count exceeds this pool’s limit. Choose fewer pool workers.";
}

export function usePlacement(
  { projectId, workspaceId, mode, agent, branch, fleet }: RunDraft,
  permissionOverride?: PermissionMode,
) {
  const overview = useOverview();
  const settings = useAppearance();
  const { client } = useSession();
  const measured = mode !== "sources";

  const projects = useMemo(
    () =>
      overview.projects.filter(
        (p) => !p.nodeId && !p.archivedAt && (!measured || p.kind === "project") && (!branch || p.id === projectId),
      ),
    [overview.projects, measured, branch, projectId],
  );

  const project = projects.find((item) => item.id === projectId);
  const scratch = project?.kind === "scratch";
  const places = useMemo(() => localPlaces(project, overview.workers), [project, overview.workers]);
  const place = places.find((item) => item.workspace.id === workspaceId);
  const worker = place?.worker;
  const workspace = place?.workspace;
  const pools = usePoolAccess(mode !== "scenario" && isPoolProject(project));
  const catalog = useWorkerPools(project, mode === "measure" && fleet.enabled && isPoolProject(project));
  const models = useResearchModels(worker, agent);

  // Share the new-thread checkout read. Scratch directories never need a Git lookup.
  const key = workspace ? JSON.stringify([workspace.id, workspace.workerId, workspace.rootPath]) : "";
  const canCheckGit = Boolean(mode !== "scenario" && pools.live && workspace && worker?.online && worker.worktrees);

  const git = useSharedQuery(
    `ListGitRefs:${key}`,
    (signal) => {
      if (!client) throw new Error("Reconnect to your gateway.");

      return client.api.listGitRefs({ workspaceId }, { signal });
    },
    canCheckGit,
    0,
  );

  const workerIssue = worker
    ? workerProblem(worker, scratch, git.data?.refs?.isRepo)
    : workspaceId
      ? "This workspace is unavailable. Choose another worker."
      : undefined;

  return {
    projects,
    project,
    scratch,
    places,
    catalog,
    fleetIssue: mode === "measure" && fleet.enabled ? fleetIssue(fleet, worker, places, catalog) : undefined,
    worker,
    workspace,
    git,
    canCheckGit,
    models,
    permissionMode:
      mode === "scenario"
        ? undefined
        : researchThreadMode(
            settings.user?.threadDefaults,
            settings.projectDefaults(projectId),
            agent?.provider,
            worker?.os,
            permissionOverride,
          ),
    workerIssue,
    accessIssue:
      measured && worker && !worker.fullAccess
        ? "Choose a worker that allows Full access to validate this setup."
        : undefined,
    modelIssue: workerIssue ? undefined : models.modelIssue,
    scenario: mode === "scenario",
    onDemand:
      mode !== "scenario" &&
      isPoolProject(project) &&
      pools.supported &&
      pools.canPrepare &&
      pools.canManage &&
      pools.canEditPolicy,
  };
}

type Target = ReturnType<typeof usePlacement>;

export function Placement({ draft, target, change, busy, editing }: Controls & { target: Target; editing: boolean }) {
  const { project, projects, worker, workspace, places, models, onDemand } = target;
  const [requesting, setRequesting] = useState(false);

  return (
    <View>
      <RunField field="projectId">
        <ProjectField
          inline
          projects={projects}
          value={draft.projectId}
          onChange={(next) => change({ projectId: next.id, ...selectWorkspace("") })}
        />
        {!projects.length && <Notice>Add a Git workspace on this gateway in Settings → Projects.</Notice>}
      </RunField>
      <RunField field="workspaceId" warning={target.workerIssue ?? target.accessIssue}>
        <ChoiceField
          inline
          label={draft.mode === "measure" && draft.fleet.enabled ? "Primary worker" : "Worker"}
          value={draft.workspaceId}
          search={places.length > 6 ? "Search workers" : undefined}
          options={places.map((item) => ({
            value: item.workspace.id,
            label: item.worker.name,
            description: item.workspace.rootPath || item.workspace.label,
            wrapLabel: true,
            online: item.worker.online,
            badge: item.worker.online ? "Online" : "Offline",
          }))}
          placeholder={!project ? "Choose a project first" : places.length ? "Choose a worker" : "No local workspaces"}
          onChange={(id) => change(selectWorkspace(id))}
        />
        {project && (editing || !target.scratch || !places.length) && (
          <WorkspaceNotes target={target} shared={draft.mode === "measure" && draft.fleet.enabled} />
        )}
      </RunField>
      {project && onDemand && (
        <>
          <Button title="Request worker" size="sm" icon="bolt" disabled={busy} onPress={() => setRequesting(true)} />
          <WorkerPoolSheet
            committedOnly
            project={project}
            preferred={workspace?.id}
            visible={requesting}
            onClose={() => setRequesting(false)}
            onUse={(next) => {
              change(selectWorkspace(next.id));
              setRequesting(false);
            }}
          />
        </>
      )}
      <RunField field="agent" warning={target.modelIssue}>
        <AgentField
          worker={worker}
          models={models}
          agent={draft.agent}
          busy={busy}
          onChange={(agent) => change({ agent })}
        />
      </RunField>
    </View>
  );
}

function WorkspaceNotes({ target, shared }: { target: Target; shared: boolean }) {
  const { scratch, places, workspace, git, canCheckGit, workerIssue } = target;

  if (!places.length)
    return (
      <Notice>
        {scratch
          ? "Connect a worker on this gateway in Settings → Workers."
          : "Add a workspace on this gateway in Settings → Projects."}
      </Notice>
    );

  if (scratch) return workspace ? <Notice>Canopy uses a private directory on the worker.</Notice> : null;

  return (
    <>
      {workspace && (
        <Notice>
          {[workspace.rootPath || workspace.label, git.data?.refs?.currentBranch].filter(Boolean).join(" · ")}
        </Notice>
      )}
      {target.scenario ? (
        <Notice>Choose an existing worker with the version 2 scenario command installed.</Notice>
      ) : shared ? (
        <Notice>Canopy uses committed code. The primary worker also shares the input files you choose.</Notice>
      ) : (
        <Notice>Canopy creates a Git worktree. Uncommitted changes stay out of the run.</Notice>
      )}
      {canCheckGit && !workerIssue && !!git.error && <Notice>Canopy couldn’t check this workspace.</Notice>}
      {canCheckGit && (!!git.error || git.data?.refs?.isRepo === false) && (
        <Button
          title="Retry Git check"
          variant="text"
          size="sm"
          busy={git.loading}
          onPress={() => void git.reload().catch(() => undefined)}
        />
      )}
    </>
  );
}
