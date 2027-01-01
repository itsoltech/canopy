import { AgentTool, type ui } from "@canopy/contracts";
import { previewWork } from "@canopy/domain/agent-tool-settings";
import type { WorkerConnection } from "../worker-link/index.ts";

export interface PreviewSource {
  activity: ui.ThreadAutomationActivity;
  worker: WeakRef<WorkerConnection>;
  lease?: AbortSignal | undefined;
  expires: number;
  otherWork?: Set<string>;
}

const betweenCallsMs = 15_000;

/** Only the current turn's live selectors. No images, tool arguments or transcript references. */
export class PreviewSources {
  readonly #threads = new Map<string, Map<string, PreviewSource>>();

  constructor(readonly reset: (thread: string, id: string) => void) {}

  start(
    thread: string,
    activity: ui.ThreadAutomationActivity,
    worker: WorkerConnection,
    expires: number,
    lease?: AbortSignal,
  ) {
    if (!activity.reportsCompletion) return;
    const calls = this.#threads.get(thread) ?? new Map<string, PreviewSource>();

    for (const [id, source] of calls) {
      if (source.activity.settled || source.activity.turnId !== activity.turnId || source.worker.deref() !== worker)
        calls.delete(id);
    }

    if (calls.size >= 32) calls.clear();
    calls.set(activity.id, { activity, worker: new WeakRef(worker), expires, lease });
    this.#threads.delete(thread);
    this.#threads.set(thread, calls);

    if (this.#threads.size > 256) {
      const oldest = this.#threads.keys().next().value;

      if (oldest) this.#threads.delete(oldest);
    }
  }

  clear(thread: string, tool: AgentTool, notify = false) {
    const calls = this.#threads.get(thread);

    if (!calls) return;

    for (const [id, source] of calls) {
      if (source.activity.tool !== tool) continue;
      calls.delete(id);

      if (notify) this.reset(thread, id);
    }

    if (!calls.size) this.#threads.delete(thread);
  }

  revoke(workerId: string, tool: AgentTool) {
    for (const [thread, calls] of this.#threads) {
      for (const [id, { activity }] of calls) {
        if (activity.tool !== tool || (activity.executorWorkerId || activity.workerId) !== workerId) continue;
        calls.delete(id);
        this.reset(thread, id);
      }

      if (!calls.size) this.#threads.delete(thread);
    }
  }

  update(thread: string, change: ui.ThreadUpdate["change"]) {
    const calls = this.#threads.get(thread);

    if (!calls) return;

    switch (change.case) {
      case "automationActivityFinished": {
        const source = calls.get(change.value.id);

        if (!source || source.activity !== change.value) return;

        if (calls.size > 1 || source.otherWork?.size || source.expires <= Date.now()) calls.delete(change.value.id);
        else {
          source.activity = { ...source.activity, settled: true, reportsCompletion: false };
          source.expires = Date.now() + betweenCallsMs;
        }

        break;
      }

      case "automationActivityReset":
        if (change.value) calls.delete(change.value);
        else calls.clear();
        break;
      case "lockedDesktopActivity":
        this.clear(thread, AgentTool.DESKTOP);
        break;
      case "thread":
        if (change.value.archivedAt || change.value.deletedAt || change.value.rewindPending) calls.clear();
        break;
      case "turn":
        if (change.value.status !== "running" && change.value.status !== "queued") {
          for (const [id, source] of calls) if (source.activity.turnId === change.value.id) calls.delete(id);
        }

        break;
      case "event": {
        const event = change.value.event;

        if (!event || event.body.case === "itemDelta") return;

        for (const [id, source] of calls) {
          const { activity } = source;

          if (activity.turnId !== event.turnId) continue;

          if (event.body.case === "turnFinished") calls.delete(id);
          else if (event.body.case === "itemCompleted" && event.body.value.item)
            source.otherWork?.delete(event.body.value.item.itemId);
          else if (event.body.case === "itemStarted" && event.body.value.item) {
            const item = event.body.value.item;
            const work = previewWork(item, activity.tool);

            if (!work || work === "visual") continue;

            if (activity.settled) calls.delete(id);
            else if (work === "other") {
              source.otherWork ??= new Set();

              if (source.otherWork.size < 32) source.otherWork.add(item.itemId);
            }
          }
        }

        break;
      }
    }

    if (!calls.size) this.#threads.delete(thread);
  }

  current(thread: string) {
    const calls = this.#threads.get(thread);

    if (!calls) return [];

    for (const [id, source] of calls) {
      if (source.expires <= Date.now() || source.lease?.aborted || !source.worker.deref()?.isOpen) calls.delete(id);
    }

    if (!calls.size) this.#threads.delete(thread);

    return [...calls.values()];
  }
}
