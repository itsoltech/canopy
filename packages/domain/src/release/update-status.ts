import type { ui } from "@canopy/contracts";
import { newerAppVersion } from "./remote-update-state.ts";

/**
 * One vocabulary for every update row on web and mobile (docs/updates.md, "Popover aktualizacji"). Settled states are
 * quiet; green is only for what was just updated.
 */
export type UpdateStatus =
  | "current"
  | "available"
  | "downloaded"
  | "queued"
  | "starting"
  | "preparing"
  | "downloading"
  | "updating"
  | "waiting"
  | "restarting"
  | "reconnecting"
  | "shutting_down"
  | "updated"
  | "failed";

export type UpdateBadgeTone = "quiet" | "neutral" | "sky" | "amber" | "emerald" | "rose";

export const UPDATE_BADGES: Record<UpdateStatus, { label: string; tone: UpdateBadgeTone }> = {
  current: { label: "Up to date", tone: "quiet" },
  available: { label: "Available", tone: "sky" },
  downloaded: { label: "Downloaded", tone: "sky" },
  queued: { label: "Queued", tone: "neutral" },
  starting: { label: "Starting", tone: "amber" },
  preparing: { label: "Preparing", tone: "amber" },
  downloading: { label: "Downloading", tone: "amber" },
  updating: { label: "Updating", tone: "amber" },
  waiting: { label: "Waiting", tone: "amber" },
  restarting: { label: "Restarting", tone: "amber" },
  reconnecting: { label: "Reconnecting", tone: "amber" },
  shutting_down: { label: "Shutting down", tone: "amber" },
  updated: { label: "Updated", tone: "emerald" },
  failed: { label: "Failed", tone: "rose" },
};

/** States that show the row's bar. */
export const updateInProgress = (status: UpdateStatus | string): boolean =>
  [
    "starting",
    "preparing",
    "downloading",
    "updating",
    "waiting",
    "restarting",
    "reconnecting",
    "shutting_down",
  ].includes(status);

export const gatewayUpdateLifecycle = (state: string | undefined): boolean =>
  state === "starting" || state === "shutting_down";

const BINARY_PHASES = new Map<string, { status: UpdateStatus; detail: string }>([
  ["starting", { status: "starting", detail: "Updates resume after the gateway starts." }],
  ["shutting_down", { status: "shutting_down", detail: "Updates resume when the gateway returns." }],
  ["queued", { status: "queued", detail: "Waiting for the worker to start the update." }],
  ["preparing", { status: "preparing", detail: "Checking the selected release." }],
  ["waiting_idle", { status: "waiting", detail: "Waits for active work to finish." }],
  ["downloading", { status: "downloading", detail: "Downloading and verifying the release." }],
  ["restarting", { status: "restarting", detail: "Waiting for the new process to start." }],
  [
    "reconnecting",
    { status: "reconnecting", detail: "The new version is running. Waiting for the worker to reconnect." },
  ],
  ["failed", { status: "failed", detail: "" }],
]);

export const binaryUpdateStatus = (state: string): UpdateStatus | undefined => BINARY_PHASES.get(state)?.status;

export const binaryUpdateDetail = (state: string, reason = ""): string =>
  (state === "waiting_idle" && reason) || BINARY_PHASES.get(state)?.detail || "";

export function gatewayRowTarget(snapshot: ui.UpdatesSnapshot): string {
  if (gatewayUpdateLifecycle(snapshot.gatewayState)) return "";

  const phase = binaryUpdateStatus(snapshot.gatewayState);

  const target =
    (phase && updateInProgress(phase) && snapshot.gatewayTargetVersion) ||
    (snapshot.gatewayUpdateAvailable && newerAppVersion(snapshot.availableVersion, snapshot.gatewayVersion)
      ? snapshot.availableVersion
      : "");

  return target === snapshot.gatewayVersion ? "" : target;
}

export function workerUpdateTarget(worker: ui.WorkerUpdate, gatewayVersion: string): string {
  if (worker.state === "ahead") return "";

  const phase = binaryUpdateStatus(worker.state);

  const target =
    (phase && worker.targetVersion) || (newerAppVersion(gatewayVersion, worker.version) ? gatewayVersion : "");

  return target === worker.version ? "" : target;
}

const RANK: Record<UpdateStatus, number> = {
  current: 0,
  available: 0,
  downloaded: 0,
  queued: 1,
  starting: 2,
  preparing: 3,
  updating: 3,
  waiting: 4,
  downloading: 5,
  restarting: 6,
  reconnecting: 7,
  shutting_down: 8,
  updated: 9,
  failed: 9,
};

/** A shared word; anything else is an edge state that explains itself (Offline, Manual update…). */
export const isUpdateStatus = (value: string | undefined): value is UpdateStatus => !!value && value in RANK;

/** Edge states keep their own words (Offline, Manual update, Checks paused…) in a neutral badge. */
export function updateBadge(status: UpdateStatus | string): { label: string; tone: UpdateBadgeTone } {
  return isUpdateStatus(status) ? UPDATE_BADGES[status] : { label: status, tone: "neutral" };
}

/**
 * While a run is active a row shows the further of its run step and its own report, so a late read of the target
 * never moves it back (Updating → Queued). Edge states of the row itself (Offline…) win over a pending step.
 */
export function furthestStatus(own: UpdateStatus | string, run: UpdateStatus | undefined): UpdateStatus | string {
  if (!run) return own;

  // A past result cannot replace a live phase or turn an offline or newly available target green.
  if (run === "updated" && own !== "current") return own;

  if (run === "failed" && gatewayUpdateLifecycle(own)) return own;

  if (!isUpdateStatus(own)) return run === "failed" ? run : own;

  return RANK[run] > RANK[own] ? run : own;
}

/** "Updated" and the finished summary stay for an hour; then the row is simply up to date. */
export const UPDATED_FRESH_MS = 60 * 60_000;

/** An announced restart longer than this is overdue: only then does the row warn. */
export const RESTART_WARNING_MS = 3 * 60_000;

export interface UpdateTarget {
  kind: string;
  nodeId?: string | undefined;
  workerId?: string | undefined;
  provider?: number | undefined;
}

/** The row an Update all step belongs to: the same key from a step and from the row that shows it. */
export const updateTargetKey = (target: UpdateTarget): string =>
  [target.kind, target.nodeId ?? "", target.workerId ?? "", target.provider ?? 0].join("/");

const fresh = (at: string, now: number) => !!at && now - Date.parse(at) < UPDATED_FRESH_MS;

function stepStatus(step: ui.UpdateStep, now: number): UpdateStatus | undefined {
  if (step.state === "queued") return "queued";

  if (step.state === "running") return "updating";

  if (step.state === "succeeded") return fresh(step.finishedAt, now) ? "updated" : undefined;

  if (step.state === "failed" || step.state === "blocked") return "failed";

  return undefined;
}

/** Each row's state from the current run; superseded and dismissed runs no longer speak for any row. */
export function runStatuses(run: ui.UpdateRun | undefined, now = Date.now()): Map<string, UpdateStatus> {
  const statuses = new Map<string, UpdateStatus>();

  if (!run || ["superseded", "dismissed"].includes(run.state)) return statuses;

  for (const step of run.steps) {
    const status = stepStatus(step, now);

    if (status) statuses.set(updateTargetKey(step), status);
  }

  return statuses;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The popover's one summary of a run: a single counter (finished of planned, failures only when there are some) and
 * the bar's value. Undefined when the run has nothing left to say.
 */
export function updateRunSummary(
  run: ui.UpdateRun | undefined,
  now = Date.now(),
): { text: string; tone: "ink" | "rose"; progress: number | undefined } | undefined {
  if (!run || ["superseded", "dismissed"].includes(run.state)) return undefined;
  const steps = run.steps.filter((step) => !["skipped", "dismissed", "cancelled"].includes(step.state));
  const succeeded = steps.filter((step) => step.state === "succeeded").length;
  const failed = steps.filter((step) => ["failed", "blocked"].includes(step.state)).length;
  const done = succeeded + failed;

  if (run.state === "running")
    return {
      text: `Updating · ${done} of ${steps.length} done${failed ? ` · ${failed} failed` : ""}`,
      tone: "ink",
      progress: steps.length ? (done / steps.length) * 100 : 0,
    };

  if (run.state === "cancelled") {
    const cancellation = run.steps.find((step) => step.kind === "gateway" && step.state === "cancelled");

    return cancellation && fresh(cancellation.finishedAt, now)
      ? { text: "Updates cancelled", tone: "ink", progress: undefined }
      : undefined;
  }

  if (failed)
    return {
      text: `${plural(failed, "update")} failed${succeeded ? ` · ${succeeded} updated` : ""}`,
      tone: "rose",
      progress: undefined,
    };

  const finished = steps.reduce((latest, step) => (step.finishedAt > latest ? step.finishedAt : latest), "");

  if (run.state === "succeeded" && succeeded && fresh(finished, now))
    return {
      text: succeeded === 1 ? "1 update finished" : `All ${succeeded} updates finished`,
      tone: "ink",
      progress: undefined,
    };

  return undefined;
}

/** A computer restarting for its own update: calm until it is overdue. */
export function restartDetail(sinceMs: bigint | number, now = Date.now()) {
  const since = Number(sinceMs);
  const elapsed = since ? now - since : 0;

  if (elapsed < RESTART_WARNING_MS) return { text: "Restarting to update…", overdue: false };

  return {
    text: `Still restarting after ${Math.round(elapsed / 60_000)} min. Check that computer.`,
    overdue: true,
  };
}
