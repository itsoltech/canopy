import type { ui } from "@canopy/contracts";
import { newerAppVersion, reachedUpdateVersion } from "@canopy/domain/release/remote-update-state";
import { gatewayUpdateLifecycle } from "@canopy/domain/release/update-status";
import { dependencyFailureReason, succeedUpdate, updateDependencies } from "./center-scheduling.ts";
import { remoteStepCurrent, remoteStepDismissed } from "./remote-outcome.ts";

export const needsRetry = (item: { state: string }): boolean => ["failed", "blocked"].includes(item.state);

function stoppedStepOutcome(step: ui.UpdateStep, run: ui.UpdateRun, snapshot: ui.UpdatesSnapshot) {
  if (step.kind === "gateway")
    return reachedUpdateVersion(snapshot.gatewayVersion, step.version) && !gatewayUpdateLifecycle(snapshot.gatewayState)
      ? "succeeded"
      : undefined;

  if (step.kind === "worker") {
    const computer = step.nodeId ? snapshot.computers.find((item) => item.nodeId === step.nodeId) : undefined;
    const home = step.nodeId ? (computer?.presence === "connected" ? computer.updates : undefined) : snapshot;
    const worker = home?.workers.find((item) => item.workerId === step.workerId);

    if (
      worker?.connected &&
      worker.compatibility === "compatible" &&
      reachedUpdateVersion(worker.version, step.version)
    )
      return "succeeded";

    // This worker was blocked before launch. Its old pinned release can no longer match the gateway.
    if (
      home &&
      step.state === "blocked" &&
      !step.startedAt &&
      !gatewayUpdateLifecycle(home.gatewayState) &&
      newerAppVersion(home.gatewayVersion, step.version) &&
      updateDependencies(step, run.steps).some(
        (dependency) =>
          dependency.kind === "gateway" &&
          dependency.version === step.version &&
          step.reason === dependencyFailureReason(dependency),
      )
    )
      return "dismissed";

    return undefined;
  }

  if (remoteStepDismissed(step, snapshot)) return "dismissed";

  if (remoteStepCurrent(step, snapshot)) return "succeeded";

  return undefined;
}

/** Reconcile the recorded outcome without dispatching a command or changing a pinned version. */
export function reconcileStoppedRun(run: ui.UpdateRun, snapshot: ui.UpdatesSnapshot): boolean {
  if (!needsRetry(run)) return false;
  let changed = false;

  for (const step of run.steps.filter(needsRetry)) {
    const outcome = stoppedStepOutcome(step, run, snapshot);

    if (!outcome) continue;

    if (outcome === "succeeded") succeedUpdate(step);
    else step.state = outcome;
    step.reason = "";
    changed = true;
  }

  if (!changed) return false;
  const remaining = run.steps.find(needsRetry);
  run.state =
    remaining?.state ??
    (run.steps.every((step) => ["succeeded", "skipped"].includes(step.state)) ? "succeeded" : "superseded");
  run.reason = remaining ? `${remaining.label}: ${remaining.reason}` : "";

  return true;
}
