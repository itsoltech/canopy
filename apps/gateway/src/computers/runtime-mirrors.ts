import { backgroundFailure } from "../background-failure.ts";
import { create, type DescMethod, type Message } from "@bufbuild/protobuf";

import { Code, ConnectError } from "@connectrpc/connect";

import { bots, computerLink as link } from "@canopy/contracts";

import {
  REMOTE_BOTS,
  THREAD_MIRROR,
  THREAD_MIRROR_DELTA,
  THREAD_WATCH_LIVENESS,
  THREAD_RANGES,
} from "@canopy/domain/computers";

import { computersState, type ComputerChange } from "./runtime-context.ts";
import type { LinkedComputers } from "./runtime.ts";
import type { ModuleId } from "@canopy/domain";
import { MIRROR_PAUSED } from "./capabilities.ts";
import { WatchLease, watchTiming } from "./watch-liveness.ts";
import { linkedMessage } from "./remote.ts";
import { consumeThreadRanges } from "./range-consume.ts";

export function computersEmit(hostContext: LinkedComputers, nodeId: string, removed = false) {
  if (removed) {
    hostContext.reads.forget(nodeId);
    hostContext[computersState].names.delete(nodeId);
    hostContext[computersState].capabilities.delete(nodeId);
    hostContext[computersState].staleMirrors.delete(nodeId);
  }

  for (const listener of hostContext[computersState].listeners) {
    try {
      listener({ nodeId, removed });
    } catch (cause) {
      backgroundFailure("Linked computer change subscriber failed")(cause);
    }
  }

  computersSyncMirror(hostContext, nodeId);

  // A relay's own reachability is part of every indirect computer's presence.
  for (const p of hostContext.relay.entries.values())
    if (p.via_node_id === nodeId) {
      for (const listener of hostContext[computersState].listeners) {
        try {
          listener({ nodeId: p.node_id, removed: false });
        } catch (cause) {
          backgroundFailure("Linked computer change subscriber failed")(cause);
        }
      }

      computersSyncMirror(hostContext, p.node_id);
    }

  hostContext.relay.check();
}

function canMirror(host: LinkedComputers, node: string, module: ModuleId) {
  const capability = module === "threads" ? THREAD_MIRROR : REMOTE_BOTS;
  const peer = host.capabilities(node);

  return (
    !host[computersState].stopped &&
    !host.mirrorModules[module].signal.aborted &&
    !peer.includes(MIRROR_PAUSED[module]) &&
    peer.includes(capability) &&
    host.hello().capabilities.includes(capability) &&
    host.reachable().includes(node)
  );
}

export function computersSyncMirror(hostContext: LinkedComputers, nodeId: string) {
  computersSyncBotMirror(hostContext, nodeId);

  if (!canMirror(hostContext, nodeId, "threads")) {
    hostContext[computersState].mirroring.get(nodeId)?.abort();

    return;
  }

  if (hostContext[computersState].mirroring.has(nodeId)) return;
  const controller = new AbortController();
  hostContext[computersState].mirroring.set(nodeId, controller);

  const task = (async () => {
    const timing = watchTiming(hostContext);

    const heartbeat =
      hostContext.hello().capabilities.includes(THREAD_WATCH_LIVENESS) &&
      hostContext.capabilities(nodeId).includes(THREAD_WATCH_LIVENESS);

    const lease = new WatchLease(controller.signal, heartbeat ? timing.timeoutMs : timing.legacyProbeMs);

    const ranges =
      hostContext.hello().capabilities.includes(THREAD_RANGES) &&
      hostContext.capabilities(nodeId).includes(THREAD_RANGES);

    try {
      const cursor = (await hostContext.mirror.state(nodeId))?.cursor ?? "";
      const subscription = ranges ? await hostContext.ranges.begin(nodeId) : "";
      const method = link.ThreadMirrorService.method.watchThreadMirror;

      const updates = hostContext.remote(
        nodeId,
        method,
        create(link.MirrorRequestSchema, {
          cursor,
          ranges,
          threadCursors: ranges ? await hostContext.ranges.cursors(nodeId) : [],
          heartbeat,
          incremental:
            hostContext.hello().capabilities.includes(THREAD_MIRROR_DELTA) &&
            hostContext.capabilities(nodeId).includes(THREAD_MIRROR_DELTA),
        }),
        lease.signal,
      );

      async function* guarded() {
        for await (const message of updates) {
          lease.signal.throwIfAborted();

          if (heartbeat) lease.renew(timing.timeoutMs);
          const frame = linkedMessage(link.MirrorUpdateSchema, message);

          if (!heartbeat && frame.commit) lease.renew(timing.legacyProbeMs);
          yield message;
        }
      }

      const notify = () => {
        hostContext[computersState].staleMirrors.delete(nodeId);

        for (const listener of hostContext[computersState].listeners) {
          try {
            listener({ nodeId, removed: false });
          } catch (cause) {
            backgroundFailure("Linked computer change subscriber failed")(cause);
          }
        }
      };

      console.debug("Linked thread mirror subscribed", { peer: nodeId, side: "subscriber" });

      if (ranges) await consumeThreadRanges(hostContext, nodeId, subscription, guarded(), lease.signal, notify);
      else
        await hostContext.mirror.consume(nodeId, guarded(), notify, lease.signal, () => {
          if (hostContext[computersState].staleMirrors.has(nodeId)) notify();
        });
    } catch (error) {
      if (!controller.signal.aborted) {
        const code = error instanceof ConnectError ? error.code : Code.Unknown;
        const scheduled = !heartbeat && code === Code.DeadlineExceeded;

        const disconnected =
          code === Code.Unavailable &&
          ((error instanceof ConnectError && error.metadata.get("canopy-link-closed") === "true") ||
            !hostContext.canCall(nodeId));

        if (!scheduled && !disconnected && !hostContext[computersState].staleMirrors.has(nodeId))
          hostContext[computersState].staleMirrors.set(nodeId, Date.now());
        const log = scheduled || disconnected ? console.debug : console.warn;
        hostContext.diagnostics(
          nodeId,
          scheduled ? 213 : code === Code.DataLoss ? 211 : code === Code.DeadlineExceeded ? 212 : 214,
          1,
        );
        log("Linked thread mirror resynchronizing", {
          peer: nodeId,
          reason: scheduled
            ? "legacy_probe"
            : code === Code.DataLoss
              ? "gap"
              : code === Code.DeadlineExceeded
                ? "stall"
                : "stream_error",
          code,
        });

        if (!ranges && [Code.DataLoss, Code.DeadlineExceeded].includes(code))
          await hostContext.mirror.clearCursor(nodeId);

        for (const listener of hostContext[computersState].listeners) {
          try {
            listener({ nodeId, removed: false });
          } catch (cause) {
            backgroundFailure("Linked computer change subscriber failed")(cause);
          }
        }
      }
    } finally {
      lease.close();

      if (hostContext[computersState].mirroring.get(nodeId) === controller)
        hostContext[computersState].mirroring.delete(nodeId);
    }
  })();

  hostContext[computersState].tasks.add(task);
  // A failed cursor write can reject during shutdown too. Observe both outcomes
  // without creating an unhandled rejected promise from finally().
  void task.then(
    () => hostContext[computersState].tasks.delete(task),
    () => hostContext[computersState].tasks.delete(task),
  );
}

export function computersSyncBotMirror(hostContext: LinkedComputers, nodeId: string) {
  if (!canMirror(hostContext, nodeId, "bots")) {
    hostContext[computersState].botMirroring.get(nodeId)?.abort();

    return;
  }

  if (hostContext[computersState].botMirroring.has(nodeId)) return;
  const controller = new AbortController();
  hostContext[computersState].botMirroring.set(nodeId, controller);

  const task = (async () => {
    try {
      const cursor = await hostContext.botMirror.cursor(nodeId);
      await hostContext.botMirror.consume(
        nodeId,
        hostContext.remote(
          nodeId,
          link.LinkedAgentsService.method.watchBotMirror,
          create(link.MirrorRequestSchema, { cursor }),
          controller.signal,
        ),
        () => {
          hostContext.reads.due(nodeId, "ListBots");

          for (const listener of hostContext[computersState].listeners) {
            try {
              listener({ nodeId, removed: false, botsChanged: true });
            } catch (cause) {
              backgroundFailure("Linked computer change subscriber failed")(cause);
            }
          }
        },
        controller.signal,
      );
    } catch (cause) {
      // Revoking remote access can end the stream before the presence update arrives.
      const revoked = cause instanceof ConnectError && cause.code === Code.PermissionDenied;

      if (!revoked && !controller.signal.aborted && canMirror(hostContext, nodeId, "bots"))
        backgroundFailure("Linked bot mirror stream failed")(cause);
    } finally {
      if (hostContext[computersState].botMirroring.get(nodeId) === controller)
        hostContext[computersState].botMirroring.delete(nodeId);
    }
  })();

  hostContext[computersState].tasks.add(task);
  void task.then(
    () => hostContext[computersState].tasks.delete(task),
    () => hostContext[computersState].tasks.delete(task),
  );
}

/** A watch can observe another client's reset before the asynchronous mirror commits its replacement. */
export async function confirmRemoteBotHistory(
  host: LinkedComputers,
  nodeId: string,
  method: DescMethod,
  request: Message,
  response: Message,
) {
  if (method.name === "SummarizeBotConversation")
    return forgetSummarizedBot(host, nodeId, linkedMessage(bots.SummarizeBotConversationRequestSchema, request).botId);

  if (method.name !== "WatchBotConversation") return;
  const watch = linkedMessage(bots.WatchBotConversationRequestSchema, request);
  const chat = linkedMessage(bots.BotConversationSchema, response);

  if (!watch.incremental || chat.delta || !chat.bot || !chat.cursor || (watch.beforeSeq > 0n && !chat.historyReset))
    return;

  if (!chat.bot.historyGeneration && !watch.cursor) return;

  if (!(await host.botMirror.matchesGeneration(nodeId, chat.bot))) await forgetSummarizedBot(host, nodeId, chat.bot.id);
}

/** Fence any partially received batch before removing the confirmed reset's pre-reset projections. */
async function forgetSummarizedBot(host: LinkedComputers, nodeId: string, botId: string) {
  const mirroring = host[computersState].botMirroring;
  mirroring.get(nodeId)?.abort();
  host.reads.forget(nodeId, new Set(["ListBots"]));
  await host.botMirror.discard(nodeId, botId);

  // A concurrent reconnect may have subscribed with the retired cursor while the deletion was queued.
  mirroring.get(nodeId)?.abort();
  mirroring.delete(nodeId);
  computersSyncBotMirror(host, nodeId);
}

export interface ComputersMirrorsMethods {
  subscribe(listener: (change: ComputerChange) => void): () => void;
}

export const computersMirrorsMethods: ComputersMirrorsMethods = {
  subscribe(this: LinkedComputers, listener: (change: ComputerChange) => void) {
    this[computersState].listeners.add(listener);

    return () => {
      this[computersState].listeners.delete(listener);
    };
  },
};
