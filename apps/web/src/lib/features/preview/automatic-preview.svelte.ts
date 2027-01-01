import type { ui } from "@canopy/contracts";
import {
  previewSelection,
  type PreviewActivity,
  type PreviewSelection,
} from "@canopy/client-state/thread-preview-activity";

export type { PreviewSelection } from "@canopy/client-state/thread-preview-activity";

import { SvelteMap } from "svelte/reactivity";
import { threadCache } from "#lib/features/threads/thread-cache.ts";

// Only a per-thread minimize preference survives leaving the screen. The live gateway confirms the source on return.
const minimized = new SvelteMap<string, string>();

threadCache.onRelease((id) => (id === undefined ? minimized.clear() : minimized.delete(id)));

interface PreviewSource {
  thread: Pick<ui.Thread, "id" | "workerId" | "nodeId" | "archivedAt" | "deletedAt"> | undefined;
  connection: string;
  previewActivity: PreviewActivity | undefined;
}

export class AutomaticPreview {
  constructor(readonly source: () => PreviewSource) {}

  readonly #current = $derived.by(() => {
    const view = this.source();
    const thread = view.thread;
    const current = view.previewActivity;

    // Admissions come only from the live watch, which clears them on disconnect. The
    // same watch can deliver several history batches before its cursor catches up.
    return (view.connection === "live" || view.connection === "syncing") &&
      thread &&
      !thread.archivedAt &&
      !thread.deletedAt &&
      current?.activity.workerId === thread.workerId
      ? current
      : undefined;
  });

  readonly selection: PreviewSelection | undefined = $derived.by(() => {
    const activity = this.#current?.activity;

    return activity && previewSelection(activity, this.source().thread?.nodeId);
  });

  get settled(): boolean {
    return this.#current?.settled ?? false;
  }
  get admissionId(): string {
    return this.#current?.admissionId ?? "";
  }
  get workerId(): string {
    return this.#current?.activity.workerId ?? "";
  }
  get turnId(): string {
    return this.#current?.activity.turnId ?? "";
  }
  get minimized(): boolean {
    const thread = this.source().thread;

    return Boolean(thread && minimized.get(thread.id) === thread.workerId);
  }
  set minimized(value: boolean) {
    const thread = this.source().thread;

    if (!thread) return;
    minimized.delete(thread.id);

    if (value) {
      minimized.set(thread.id, thread.workerId);

      if (minimized.size > 32) {
        const oldest = minimized.keys().next().value;

        if (oldest !== undefined) minimized.delete(oldest);
      }
    }
  }
}
