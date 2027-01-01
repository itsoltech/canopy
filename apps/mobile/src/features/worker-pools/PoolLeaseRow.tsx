import { useLayoutEffect, useRef } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { useOverview } from "../../state/overview";
import { useOverviewThread } from "../../state/overview-threads";
import { Button, Notice } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { useDateTime } from "../settings/display";
import { SettingsActions, SettingsRow } from "../settings/SettingsGroup";
import { useSettingsAction, workersFollowStream } from "../settings/resource";
import { dockerHostSummary, finished, runEstimate, usd, type PoolCatalog } from "./pools";

const states = new Map([
  ["queued", "Queued"],
  ["creating", "Creating worker…"],
  ["warming", "Preparing standby worker…"],
  ["warm", "On standby"],
  ["enrolling", "Connecting worker…"],
  ["copying", "Copying project…"],
  ["ready", "Ready"],
  ["stopping", "Stopping worker…"],
  ["stopped", "Stopped"],
  ["starting", "Resuming worker…"],
  ["recovering", "Returning work to the source worker…"],
  ["deleting", "Deleting worker…"],
  ["deleted", "Deleted"],
  ["failed", "Setup failed"],
  ["missing", "Worker missing"],
]);

const actions = {
  cancel: "Cancel request",
  stop: "Stop worker",
  resume: "Resume worker",
  delete: "Delete worker",
};

type Action = keyof typeof actions;

type UseWorkspace = (workspace: ui.Workspace) => void;

function availableActions(lease: ui.WorkerPoolLease): Action[] {
  if (lease.trial && !["queued", "creating", "enrolling"].includes(lease.state)) return [];

  switch (lease.state) {
    case "queued":
    case "creating":
    case "enrolling":
    case "copying":
      return ["cancel"];
    case "warm":
      return ["delete"];
    case "ready":
      return ["stop", "delete"];
    case "stopped":
      return ["resume", "delete"];
    default:
      return [];
  }
}

function resumeDescription(pool: ui.WorkerPool, lease: ui.WorkerPoolLease) {
  const runtime = pool.hourlyUsd
    ? runEstimate(pool) + " Canopy reserves the full estimate when you resume."
    : runEstimate(pool);

  if (!lease.automationKind) return runtime;

  // An owner can resume after access changes. A zero policy limit never removes a saved limit.
  const cap = pool.policy?.automation?.maxTaskUsd || lease.maxTaskUsd;

  if (!pool.hourlyUsd) return cap ? `${runtime}\n\nTask limit inactive · ${usd(cap)}` : runtime;

  const budget = !cap
    ? "The pool has no per-task limit."
    : cap !== lease.maxTaskUsd
      ? `Resuming sets the task limit to ${usd(cap)} across all runs.`
      : `Earlier runs count toward the ${usd(cap)} task limit.`;

  return `${runtime}\n\n${budget} Estimated cost so far is ${usd(lease.costUsd)}.`;
}

function actionDescription(action: Action, pool: ui.WorkerPool, lease: ui.WorkerPoolLease) {
  switch (action) {
    case "cancel":
      return "Canopy stops preparing this worker and removes its temporary files. The source workspace stays intact.";
    case "stop":
      return "Threads on this worker pause until it resumes. Canopy keeps the workspace while the worker is stopped.";
    case "resume":
      return resumeDescription(pool, lease);
    case "delete":
      return "This permanently deletes the worker and its files. The source workspace stays intact. Save changes elsewhere first. You can’t undo this.";
  }
}

function estimatedCost(lease: ui.WorkerPoolLease, pool?: ui.WorkerPool) {
  if (!pool?.hourlyUsd) {
    const cost = lease.costUsd ? `Estimated total · ${usd(lease.costUsd)}\n` : "";

    return cost + (lease.maxTaskUsd ? "No hourly estimate · Task limit inactive" : "No hourly estimate");
  }

  if (!lease.automationKind) return lease.state === "queued" ? "" : `Estimated cost · ${usd(lease.costUsd)}`;

  const total = usd(lease.costUsd);

  return lease.maxTaskUsd
    ? `Estimated total · ${total} of ${usd(lease.maxTaskUsd)} task limit`
    : `Estimated total · ${total} · No task limit`;
}

function useRequester(lease: ui.WorkerPoolLease, catalog: PoolCatalog) {
  const { automationId, automationKind } = lease;
  const thread = useOverviewThread(automationKind === "agent" ? automationId : undefined);

  if (automationKind === "agent") return `Agent thread · ${(!thread?.nodeId && thread?.title) || automationId}`;

  if (automationKind === "bot") {
    const bot = catalog.snapshot.data?.automationBots.find((item) => item.id === automationId);

    return `Bot · ${bot?.name || automationId}`;
  }

  return "";
}

function leaseStatus(lease: ui.WorkerPoolLease, pool?: ui.WorkerPool) {
  if (lease.trial && lease.state === "deleted" && !lease.error) return "Test passed · Worker deleted";

  if (lease.trial && lease.state === "failed") return "Test failed";

  if (lease.state === "copying") {
    if (lease.gitHead) return pool?.runSetup ? "Cloning and setting up the project…" : "Cloning the project…";

    if (pool?.runSetup) return "Copying and setting up the project…";
  }

  return states.get(lease.state) ?? "Status unavailable";
}

export function PoolLeaseRow({
  lease,
  catalog,
  onUse,
}: {
  lease: ui.WorkerPoolLease;
  catalog: PoolCatalog;
  onUse?: UseWorkspace;
}) {
  const { projects, workers, stream } = useOverview();
  const format = useDateTime();
  const project = projects.find((p) => p.id === lease.projectId && !p.nodeId);
  const worker = workers.find((w) => w.id === lease.workerId && !w.nodeId);
  const workspace = project?.workspaces.find((w) => w.id === lease.workspaceId && w.workerId === lease.workerId);
  const pool = catalog.snapshot.data?.pools.find((p) => p.id === lease.poolId);
  const name = worker?.name || `${pool?.name ?? lease.poolId} · ${lease.id.slice(-8)}`;
  const selectable = !lease.trial && onUse && lease.state === "ready";
  const usable = worker?.online && !worker.revokedAt && stream.connection === "live" && catalog.live;
  const selectWorker = selectable && workspace && usable ? () => onUse(workspace) : undefined;
  const requester = useRequester(lease, catalog);
  const cancelled = lease.trial && lease.error === "Test cancelled.";

  const source = [
    lease.trial ? "Worker test" : project?.name,
    lease.gitHead || lease.gitBranch
      ? ["SSH clone", lease.gitBranch, lease.gitHead.slice(0, 8)].filter(Boolean).join(" · ")
      : lease.sourceWorkspaceId && (lease.includeChanges ? "Eligible local changes" : "Latest commit only"),
  ]
    .filter(Boolean)
    .join(" · ");

  const time =
    !finished(lease) && lease.expiresMs > 0n
      ? `${lease.state === "stopped" ? "Retention ends" : "Runtime ends"} ${format(lease.expiresMs / 1000n)}`
      : `Created ${format(lease.createdMs / 1000n)}`;

  const summary = [source, requester, time, estimatedCost(lease, pool)].filter(Boolean).join("\n");

  return (
    <SettingsRow title={name} description={summary}>
      <Notice>{cancelled && finished(lease) ? "Test cancelled" : leaseStatus(lease, pool)}</Notice>
      {!!lease.error && !cancelled && <Notice error={lease.state !== "queued"}>{lease.error}</Notice>}
      {selectable && !selectWorker && <Notice>Waiting for the worker and workspace to connect…</Notice>}
      {pool && availableActions(lease).length > 0 && (
        <LeaseActions
          key={`${lease.state}:${pool.policy?.enabled}:${pool.policy?.revision}`}
          lease={lease}
          pool={pool}
          name={name}
          catalog={catalog}
          onUse={selectWorker}
        />
      )}
    </SettingsRow>
  );
}

function LeaseActions({
  lease,
  pool,
  name,
  catalog,
  onUse,
}: {
  lease: ui.WorkerPoolLease;
  pool: ui.WorkerPool;
  name: string;
  catalog: PoolCatalog;
  onUse?: () => void;
}) {
  const action = useSettingsAction(
    {
      ...workersFollowStream,
      describeFailure: (cause) =>
        cause instanceof ConnectError && (cause.code === Code.InvalidArgument || cause.code === Code.FailedPrecondition)
          ? cause.rawMessage
          : undefined,
    },
    "Couldn’t confirm the change. Refresh the worker list before trying again.",
  );

  const host = dockerHostSummary(pool, catalog.snapshot.data?.dockerWorkers);
  const enabled = catalog.live && !catalog.snapshot.error && !action.busy;
  const allowed = useRef(false);

  useLayoutEffect(() => {
    allowed.current = enabled;

    return () => {
      allowed.current = false;
    };
  }, [enabled]);

  async function manage(command: Action) {
    if (!allowed.current || (command === "resume" && !pool.policy?.enabled)) return;
    const updated = await action.run((api) => api.managePoolWorker({ id: lease.id, action: command }));

    if (updated) catalog.received(updated);
    else catalog.refresh();
  }

  return (
    <>
      {(action.error || action.inlineError) && <Notice error>{action.inlineError || action.error}</Notice>}
      {lease.state === "stopped" && catalog.canManage && (
        <>
          {!pool.policy?.enabled && (
            <Notice>
              {catalog.canEditPolicy
                ? "This pool is disabled. Enable it in Edit policy."
                : "This pool is disabled. Update Canopy on the gateway to edit its policy."}
            </Notice>
          )}
          {!!lease.projectId && <Notice>Resume the worker to recover files or move threads before deleting it.</Notice>}
        </>
      )}
      <SettingsActions>
        {onUse && (
          <Button
            title="Use worker"
            label={`Use worker ${name}`}
            size="sm"
            reserveTouchTarget
            disabled={!enabled}
            onPress={onUse}
          />
        )}
        {catalog.canManage &&
          availableActions(lease).map((command) => (
            <Button
              key={command}
              size="sm"
              reserveTouchTarget
              title={actions[command]}
              label={`${actions[command]}, ${name}`}
              disabled={!enabled || (command === "resume" && !pool.policy?.enabled)}
              variant={command === "delete" ? "ghost" : "secondary"}
              onPress={() =>
                confirm({
                  title: `${actions[command]}?`,
                  description: [name, host, actionDescription(command, pool, lease)].filter(Boolean).join("\n\n"),
                  confirm: actions[command],
                  danger: command === "delete" || command === "cancel",
                  action: () => void manage(command),
                })
              }
            />
          ))}
      </SettingsActions>
    </>
  );
}
