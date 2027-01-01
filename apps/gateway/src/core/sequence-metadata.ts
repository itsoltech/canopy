import { create, toBinary } from "@bufbuild/protobuf";
import { type AgentTool, ui } from "@canopy/contracts";
import type { GatewayCore } from "./core.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState } from "./core-context.ts";
import type { PreviewSource } from "./preview-sources.ts";
import { getRemoteDevices } from "./remote-devices.ts";

// Fan-out shares immutable envelopes; charge their size once without retaining bytes or keys.
const metadataSizes = new WeakMap<ui.ThreadUpdate, number>();

function metadataKey(change: ui.ThreadUpdate["change"]): string | undefined {
  switch (change.case) {
    case "secret":
      return `secret:${change.value.requestId}`;
    case "schedule":
      return `schedule:${change.value.id}`;
    case "watchdog":
      return `watchdog:${change.value.id}`;
    case "event":
      return change.value.event?.body.case === "usageUpdated" ? "usage" : undefined;
    case "lockedDesktopActivity":
    case "automationActivity":
      return change.value.reportsCompletion ? `activity:start:${change.value.id}` : "automation";
    case "automationActivityFinished":
      return `activity:finish:${change.value.id}`;
    case "automationActivityReset":
      return `activity:reset:${change.value}`;
    default:
      return undefined;
  }
}

/** Permission-bearing controls stay at the home and outside the replication journal. */
export async function sequenceControls(core: GatewayCore, threadId: string) {
  const schedules = await core.listSchedules(create(ui.ListSchedulesRequestSchema, { threadId }));
  const secrets = await coreRun(core, (store) => store.threadSecrets(core[coreState].options.userId, threadId));
  const watchdogs = await core.watchdogs.listForThread(threadId);

  return create(ui.ThreadUpdateSchema, { change: { case: "controls", value: { schedules, secrets, watchdogs } } });
}

async function previewAllowed(
  core: GatewayCore,
  thread: string,
  activity: ui.ThreadAutomationActivity,
  allowed: Set<AgentTool>,
) {
  try {
    if (activity.deviceLeaseId)
      return await getRemoteDevices(core).allowsPreviewActivity(
        thread,
        activity.deviceLeaseId,
        activity.executorWorkerId,
      );

    if (!allowed.has(activity.tool)) {
      await core.agentTools.authorizePreview(activity.workerId, activity.tool);
      allowed.add(activity.tool);
    }

    return true;
  } catch {
    // One unavailable tool must not hide another live call in the same turn.
    return false;
  }
}

/** Only seed sources that predate this subscription and still belong to its running turn.
 * The ordinary metadata queue owns every admission received during these checks. */
async function* resumePreview(core: GatewayCore, thread: string, initial: PreviewSource[]) {
  if (!initial.length) return;

  try {
    const row = await coreRun(core, (store) => store.thread(thread));
    const turn = await coreRun(core, (store) => store.runningTurn(thread));

    if (
      !turn ||
      turn.rewind_id ||
      row.owner_user_id !== core[coreState].options.userId ||
      row.archived_at ||
      row.deleted_at ||
      row.rewind_pending_id
    )
      return;

    const allowed = new Set<AgentTool>();

    for (const source of initial) {
      const { activity } = source;

      if (activity.workerId !== row.worker_id || activity.turnId !== turn.id) continue;

      if (!(await previewAllowed(core, thread, activity, allowed))) continue;

      if (
        !core.hub.previewSources.current(thread).includes(source) ||
        core.link.connections.get(activity.workerId) !== source.worker.deref()
      )
        continue;
      const value = { ...source.activity, resumeAfterSeq: BigInt(row.last_seq) };
      yield create(ui.ThreadUpdateSchema, { change: { case: "automationActivity", value } });
    }
  } catch {
    // Unavailable preview metadata must not interrupt synchronization of the thread.
  }
}

export function sequenceMetadata(core: GatewayCore, thread: string, includePreviewActivity: boolean) {
  const pending = new Map<string, { update: ui.ThreadUpdate; bytes: number }>();
  let pendingBytes = 0;
  let version = 0;
  let closed = false;
  let lostActivity = false;
  const wake = new Set<() => void>();

  const unsubscribe = core.hub.observeThread(thread, (update) => {
    if (closed) return;
    version++;

    for (const notify of wake) notify();
    const key = metadataKey(update.change);

    if (!key) return;
    let bytes = metadataSizes.get(update);

    if (bytes === undefined) {
      bytes = toBinary(ui.ThreadUpdateSchema, update).length;
      metadataSizes.set(update, bytes);
    }

    pendingBytes += bytes - (pending.get(key)?.bytes ?? 0);
    pending.set(key, { update, bytes });

    // Controls refresh periodically. This subscriber must forget calls whose boundaries were lost.
    if (pending.size > 128 || pendingBytes > 64 * 1024) {
      lostActivity ||= [...pending.keys()].some((key) => key.startsWith("activity:"));
      pending.clear();
      pendingBytes = 0;
    }
  });

  return {
    initial: resumePreview(core, thread, includePreviewActivity ? core.hub.previewSources.current(thread) : []),
    get version() {
      return version;
    },
    wait(previous: number, signal: AbortSignal, milliseconds: number) {
      if (previous !== version || signal.aborted) return Promise.resolve();

      return new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          wake.delete(done);
          signal.removeEventListener("abort", done);
          resolve();
        };

        const timer = setTimeout(done, milliseconds);
        wake.add(done);
        signal.addEventListener("abort", done, { once: true });
      });
    },
    drain() {
      const updates = [...pending.values()].map((entry) => entry.update);
      pending.clear();
      pendingBytes = 0;

      if (lostActivity) {
        lostActivity = false;
        updates.unshift(create(ui.ThreadUpdateSchema, { change: { case: "automationActivityReset", value: "" } }));
      }

      return updates;
    },
    close() {
      closed = true;
      unsubscribe();
      pending.clear();
      pendingBytes = 0;

      for (const notify of wake) notify();
    },
  };
}
