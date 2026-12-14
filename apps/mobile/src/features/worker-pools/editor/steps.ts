import { Code, ConnectError } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import {
  automationProblem,
  connectionError,
  dockerHostError,
  dockerHostMode,
  infrastructureError,
  newConfiguration,
  policyErrors,
  poolError,
} from "@canopy/domain/pool-editor";
import { automaticBoat, finished } from "../pools";

export type EditorTarget =
  | { kind: "add"; projectId?: string }
  | { kind: "edit"; pool: ui.WorkerPool }
  | { kind: "policy"; pool: ui.WorkerPool };

export type Update = (change: (draft: ui.PoolConfiguration) => void) => void;

export function initialDraft(target: EditorTarget, snapshot: ui.WorkerPoolsSnapshot) {
  if (target.kind === "edit") return undefined;

  if (target.kind === "policy") return create(ui.PoolConfigurationSchema, { pool: target.pool });
  const config = newConfiguration(snapshot);

  if (config.pool && target.projectId) config.pool.projectIds = [target.projectId];

  return config;
}

export function editorSteps(target: EditorTarget, automation: boolean) {
  return [
    ...(target.kind === "policy" ? [] : ["Pool access", "Infrastructure", "Worker connection"]),
    ...(target.kind === "edit" ? [] : ["Pool policy"]),
    ...(automation ? ["Automation"] : []),
    "Review",
  ];
}

export function poolLocked(snapshot: ui.WorkerPoolsSnapshot, id: string) {
  return snapshot.leases.some((lease) => lease.poolId === id && !finished(lease));
}

export function staleReason(
  target: EditorTarget,
  snapshot: ui.WorkerPoolsSnapshot,
  initial: Pick<ui.WorkerPoolsSnapshot, "automationSupported" | "dockerHostsSupported">,
) {
  const stale = "This pool changed. Reopen it to review the latest settings.";

  if (initial.dockerHostsSupported !== snapshot.dockerHostsSupported)
    return "Docker host options changed. Reopen the editor.";

  if (initial.automationSupported !== snapshot.automationSupported)
    return "Automation settings changed. Reopen the editor.";

  if (target.kind === "add") return "";
  const current = snapshot.pools.find((pool) => pool.id === target.pool.id);

  if (
    !current ||
    current.revision !== target.pool.revision ||
    current.policy?.revision !== target.pool.policy?.revision
  )
    return stale;

  if (target.kind === "edit" && poolLocked(snapshot, current.id))
    return "This pool now has workers. Finish requests and remove workers before editing.";

  return "";
}

export function stepProblem(
  step: string,
  config: ui.PoolConfiguration,
  all: boolean,
  snapshot: ui.WorkerPoolsSnapshot,
  target: EditorTarget,
) {
  const { pool } = config;

  if (!pool?.policy) return "Missing pool settings. Reopen the editor.";

  switch (step) {
    case "Pool access":
      return poolError(pool, all, snapshot.pools, target.kind === "edit");
    case "Infrastructure":
      if (automaticBoat(pool) && !snapshot.adapters.includes("boat-fork"))
        return "Automatic Boat setup is unavailable. Update the gateway and reopen the editor.";

      if (pool.driver === "external" && !snapshot.adapters.includes(config.infrastructure))
        return "Adapter unavailable. Ask the gateway operator to install it.";

      if (config.infrastructure === "docker" && snapshot.dockerHostsSupported) {
        const mode = dockerHostMode(config);

        if (mode === "worker" && !snapshot.dockerWorkers.length)
          return "No workers can host this pool. Choose another Docker host.";

        if (snapshot.dockerRemoteUnavailable && ["ssh", "tls"].includes(mode))
          return "Choose the gateway or an existing worker as the Docker host.";
        const error = dockerHostError(config, snapshot.dockerWorkers);

        if (error) return error;
      }

      return infrastructureError(config);
    case "Worker connection":
      return connectionError(config, snapshot);
    case "Pool policy":
      return Object.values(policyErrors(pool.policy)).some(Boolean) ? "Check the pool limits." : "";
    case "Automation":
      return automationProblem(pool.policy.automation, pool);
    default:
      return "";
  }
}

export function poolFailure(cause: unknown) {
  if (cause instanceof ConnectError) {
    if (cause.code === Code.FailedPrecondition) return cause.rawMessage;

    if (cause.code === Code.PermissionDenied) return "Only the gateway owner can manage pools. Check your pairing.";

    if (cause.code === Code.Unimplemented) return "Update Canopy on the gateway to manage pools.";
  }

  return "Couldn’t confirm the result. Refresh the pool list before trying again.";
}

// An unfinished number can be NaN. Protobuf clone validates uint32 fields and
// would throw while the user is still editing. Validate only on step changes.
export function editDraft(config: ui.PoolConfiguration, change: (draft: ui.PoolConfiguration) => void) {
  const draft = {
    ...config,
    settings: { ...config.settings },
    credentials: { ...config.credentials },
    storedCredentials: [...config.storedCredentials],
  };

  if (config.pool) {
    const pool = { ...config.pool, projectIds: [...config.pool.projectIds] };
    draft.pool = pool;

    if (pool.policy) {
      pool.policy = { ...pool.policy };
      const { automation } = pool.policy;

      if (automation)
        pool.policy.automation = { ...automation, botIds: [...automation.botIds], branches: [...automation.branches] };
    }
  }

  change(draft);

  return draft;
}
