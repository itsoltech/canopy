import { SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "../store/thread-sandbox.ts";
import { create } from "@bufbuild/protobuf";
import { RewindThreadSchema, ui } from "@canopy/contracts";
import { THREAD_REWIND_BEFORE_CAPABILITY, THREAD_REWIND_CAPABILITY } from "@canopy/domain/release/protocol";
import { Effect } from "effect";
import { coreState, InvalidError, UnavailableError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { coreBroadcastThread, coreRun } from "./core-broadcast.ts";
import { coreDeliver } from "./core-commands.ts";
import { rewindCommand, rewindResponse } from "../store/rewinds.ts";

async function rewindConnection(core: GatewayCore, threadId: string) {
  const thread = await core.getThread(threadId);

  if (thread.sandboxProfile) throw new InvalidError(SANDBOX_DERIVATION_UNAVAILABLE);

  if ((await coreRun(core, (s) => s.thread(threadId))).settings.browserOnly)
    throw new InvalidError("Browser-only sessions cannot rewind.");
  const connection = core.link.connections.get(thread.workerId);

  if (!connection?.isOpen) throw new UnavailableError("Connect this thread's worker before editing.");

  if (!connection.hello.capabilities.includes(THREAD_REWIND_CAPABILITY))
    throw new InvalidError("Update this thread's worker to use Edit from here.");

  return { connection, supportsBefore: connection.hello.capabilities.includes(THREAD_REWIND_BEFORE_CAPABILITY) };
}

export interface CoreRewindMethods {
  prepareThreadRewind(request: ui.ThreadRewindRequest): Promise<ui.ThreadRewindPreview>;
  rewindThread(request: ui.ThreadRewindRequest): Promise<ui.ThreadRewindResponse>;
  restoreThreadRewind(request: ui.RestoreThreadRewindRequest): Promise<ui.ThreadRewindResponse>;
  getThreadRewind(request: ui.RestoreThreadRewindRequest): Promise<ui.ThreadRewindResponse>;
}

export const coreRewindMethods: CoreRewindMethods = {
  async getThreadRewind(this: GatewayCore, request) {
    return rewindResponse(
      await coreRun(this, (store) =>
        store.rewindOperation(this[coreState].options.userId, request.threadId, request.rewindId),
      ),
    );
  },
  async prepareThreadRewind(this: GatewayCore, request) {
    const { connection, supportsBefore } = await rewindConnection(this, request.threadId);

    const point = await coreRun(this, (store) =>
      store.prepareRewind(this[coreState].options.userId, request.threadId, request.turnId, supportsBefore),
    );

    if (threadSandbox(point.thread)) throw new InvalidError(SANDBOX_DERIVATION_UNAVAILABLE);
    const spec = await coreRun(this, (store) => store.thread(request.threadId).pipe(Effect.map(store.threadSpec)));

    if (spec.sandboxProfile) throw new InvalidError(SANDBOX_DERIVATION_UNAVAILABLE);

    const files =
      point.beforeProviderTurnRef || !point.filesUnavailable
        ? await connection.sendCommand(
            {
              case: "rewindThread",
              value: create(RewindThreadSchema, {
                ...rewindCommand(point, spec),
                preview: true,
              }),
            },
            30_000,
          )
        : undefined;

    if (point.beforeProviderTurnRef && !files?.ok)
      throw new InvalidError("The rewind point is unavailable. Choose an earlier message.");

    return create(ui.ThreadRewindPreviewSchema, {
      messages: point.suffix.filter((turn) => turn.trigger === "user" && !turn.withdrawn).length,
      running: point.running,
      backgroundTasks: point.tasks,
      filesAvailable: Boolean(files?.ok && files.rewind?.filesAvailable),
      files: files?.rewind?.files ?? [],
      filesDetail:
        point.filesUnavailable ||
        files?.rewind?.filesDetail ||
        "Checkpoints cover the agent's file edits, excluding shell commands and subagents. Older messages may have no checkpoint.",
    });
  },
  async rewindThread(this: GatewayCore, request) {
    const { supportsBefore } = await rewindConnection(this, request.threadId);

    const started = await coreRun(this, (store) =>
      store.beginRewind(this[coreState].options.userId, request, supportsBefore),
    );

    await coreBroadcastThread(this, request.threadId);

    if (started.command) await coreDeliver(this, started.worker, started.command);

    return rewindResponse(
      await coreRun(this, (store) =>
        store.rewindOperation(this[coreState].options.userId, request.threadId, started.operation.id),
      ),
    );
  },
  async restoreThreadRewind(this: GatewayCore, request) {
    await rewindConnection(this, request.threadId);

    const started = await coreRun(this, (store) =>
      store.beginRestoreRewind(this[coreState].options.userId, request.threadId, request.rewindId),
    );

    await coreBroadcastThread(this, request.threadId);

    if (started.command) await coreDeliver(this, started.worker, started.command);

    return rewindResponse(
      await coreRun(this, (store) =>
        store.rewindOperation(this[coreState].options.userId, request.threadId, request.rewindId),
      ),
    );
  },
};
