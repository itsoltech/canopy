import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import type { CreativeJob } from "@canopy/domain/creative-preview";
import { isWithin } from "../git/worktrees.ts";
import { CommandError } from "./host-types.ts";

interface Scope {
  readonly threadId: string;
  readonly workspace: string;
  readonly path: string;
}

interface Active extends Scope {
  readonly root: string;
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

interface Receipt extends Scope {
  readonly controller: AbortController;
  status: CreativeJob;
}

interface Prepared {
  readonly changed: boolean;
  run(): Promise<string | undefined>;
}

/** Per host. A reservation starts before the first asynchronous source check and ends after the child exits. */
export class CreativeRenders {
  readonly #active = new Map<string, Active>();
  readonly #receipts = new Map<string, Receipt>();
  #closed = false;

  get size() {
    return this.#active.size;
  }

  async start(
    { threadId, workspace, path }: Scope,
    prepare: (root: string, signal: AbortSignal) => Promise<Prepared>,
  ): Promise<CreativeJob> {
    if (this.#closed) throw new CommandError("WORKER_DRAINING", "The worker is stopping.", false);
    const root = realpathSync(workspace);
    const out = join(root, path);

    if (this.#active.has(out))
      throw new CommandError("CREATIVE_EDIT_INVALID", "This preview is rendering. Wait until it finishes.", true);
    const controller = new AbortController();
    const { promise: done, resolve } = Promise.withResolvers<void>();
    this.#active.set(out, { threadId, workspace, path, root, controller, done });

    const release = () => {
      this.#active.delete(out);
      resolve();
    };

    try {
      const prepared = await prepare(root, controller.signal);
      controller.signal.throwIfAborted();
      const status: CreativeJob = { kind: "job", id: randomUUID(), state: "rendering", changed: prepared.changed };
      const receipt = { threadId, workspace, path, controller, status };
      this.#receipts.set(status.id, receipt);
      void this.#render(receipt, prepared).finally(release);

      return status;
    } catch (error) {
      release();
      throw error;
    }
  }

  async #render(receipt: Receipt, prepared: Prepared) {
    const { status, controller } = receipt;
    const revision = await prepared.run().catch(() => undefined);
    const cancelled = controller.signal.aborted;
    receipt.status = revision
      ? { ...status, state: "ready", revision }
      : {
          ...status,
          state: cancelled ? "cancelled" : "failed",
          message: cancelled
            ? "Rendering stopped."
            : "The render failed or the project changed. Check the project and render again.",
        };
    // Only completed receipts expire. No timer stops a running render or deletes a version.
    setTimeout(() => this.#receipts.delete(status.id), 30 * 60 * 1000).unref();
  }

  status({ threadId, workspace, path }: Scope, id: string, cancel: boolean) {
    const job = this.#receipts.get(id);

    if (!job || job.threadId !== threadId || job.workspace !== workspace || job.path !== path)
      throw new CommandError(
        "CREATIVE_EDIT_INVALID",
        "The render status is unavailable. Reload the latest version.",
        true,
      );

    if (cancel && job.status.state === "rendering") job.controller.abort();

    return job.status;
  }

  /** A sibling thread sharing a checkout may still be rendering after the moving family unloaded. */
  checkTransfer(path: string) {
    if (!this.#active.size) return;
    const checkout = realpathSync(path);

    for (const { root } of this.#active.values())
      if (isWithin(root, checkout) || isWithin(checkout, root))
        throw new CommandError(
          "CREATIVE_BUSY",
          "A Creative preview is rendering in this folder. Stop it or wait for it to finish.",
          false,
        );
  }

  closeThread(threadId: string, keepWorkspace?: string) {
    return this.#stop((job) => job.threadId === threadId && job.workspace !== keepWorkspace);
  }

  close(permanent = false) {
    this.#closed ||= permanent;

    return this.#stop(() => true);
  }

  async #stop(matches: (job: Active) => boolean) {
    const pending = Array.from(this.#active.values()).filter(matches);

    for (const job of pending) job.controller.abort();
    await Promise.all(pending.map((job) => job.done));
  }
}
