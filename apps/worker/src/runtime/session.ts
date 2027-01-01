import type { GatewayLink } from "../gateway-link/index.ts";
import { setImmediate } from "node:timers/promises";
import { writeWorkerFrame } from "../gateway-link/link.ts";
import { closeJournalWindow, journalWindow } from "../gateway-link/delivery.ts";
import { applyAck } from "../gateway-link/index.ts";
import type { WorkerHost } from "./host.ts";
import type { ManagedRuntime } from "effect";
import { Journal } from "../journal/index.ts";
import type { Command, NetworkRoutes } from "@canopy/contracts";
import { workerDiagnostics } from "../diagnostics/worker.ts";
import { create } from "@bufbuild/protobuf";
import { WorkerState, ThreadSecretReceiptSchema, ui, type ThreadSecretDelivery } from "@canopy/contracts";
import type { HostState } from "./host-state.ts";
import type { HostContext } from "./host-context.ts";
import { withDeadline } from "../providers/deadline.ts";
import type { LogPullSource } from "@canopy/logs";
import { workerTracing } from "../diagnostics/tracing.ts";

function rejectedDelivery(delivery: ThreadSecretDelivery) {
  return create(ThreadSecretReceiptSchema, {
    requestId: delivery.requestId,
    threadId: delivery.threadId,
    turnId: delivery.turnId,
    revision: delivery.revision,
    rejected: Boolean(delivery.turnId),
  });
}

export async function deliverThreadSecret(ctx: HostContext, link: GatewayLink, delivery: ThreadSecretDelivery) {
  const { state } = ctx;

  if (state.link !== link || delivery.remove || delivery.memoryOnly)
    return applyLinkSecretDelivery(state, link, delivery);

  return state.secrets.beforePrivateWrite(delivery.threadId, async () => {
    const stopped = await withDeadline(
      ctx.shells.closeThread(delivery.threadId).then(() => true),
      2_000,
      () => false,
    ).catch(() => false);

    if (!stopped || state.shuttingDown || state.closing) return rejectedDelivery(delivery);

    return applyLinkSecretDelivery(state, link, delivery);
  });
}

export function applyLinkSecretDelivery(state: HostState, link: GatewayLink, delivery: ThreadSecretDelivery) {
  if (state.link !== link) return rejectedDelivery(delivery);

  return state.secrets.apply(
    delivery,
    () =>
      state.options.runtime.runSync(
        Journal.use((j) => j.markProjectSecretTurn(delivery.threadId, delivery.turnId, delivery.memoryOnly)),
      ),
    state.cwds.get(delivery.threadId),
    state.nextWorkspaces.get(delivery.threadId),
  );
}

export interface SessionEnd {
  /** Set when the gateway asked to reconnect later (Drain). */
  readonly drainDelayMs?: number;
}

/** Serves one gateway link until it ends: config, commands, interaction answers, acks, drain. */
export async function serveLink(
  link: GatewayLink,
  host: WorkerHost,
  runtime: ManagedRuntime.ManagedRuntime<Journal, unknown>,
  log: (message: string) => void = () => {},
  networkRoutes?: (routes: NetworkRoutes) => Promise<void>,
  logs?: LogPullSource,
  onHeartbeat?: () => void,
): Promise<SessionEnd> {
  const delivery = journalWindow(
    await runtime.runPromise(Journal),
    link,
    (event) => host.sendPreviews(link, event, true),
    (event) => host.canSendEvent(event),
  );

  host.attach(link, delivery);

  const heartbeat = sessionHeartbeat(link, host, () => {
    delivery.releaseStalled();
    onHeartbeat?.();
  });

  void delivery.fill().catch(() => link.close());
  void link.closed.then(() => host.detach(link));
  let drainDelayMs: number | undefined;

  try {
    for await (const message of link.messages) {
      switch (message.payload.case) {
        case "codexVoice":
          host.voice(message.payload.value, link);
          break;
        case "agentPreview":
          host.previews.accept(message.payload.value, link);
          break;
        case "threadStorageCleanup":
          host.storage.accept(message.payload.value);
          break;
        case "threadLifecycle":
          host.applyThreadLifecycle(message.payload.value);
          break;
        case "diagnosticsTraceCommand":
          link.send({ case: "diagnosticsTraceReply", value: workerTracing.receive(message.payload.value) });
          break;
        case "diagnosticsLogCommand":
          pullDiagnostics(message.payload.value, link, logs);
          break;
        case "networkRoutes":
          // Probe concurrently: commands, heartbeats and journal acks stay on the working link.
          void networkRoutes?.(message.payload.value);
          break;
        case "agentEnvironment":
          host.environment.apply(message.payload.value);
          break;
        case "threadSecretDelivery":
          link.send({
            case: "threadSecretReceipt",
            value: await host.applySecretDelivery(link, message.payload.value),
          });
          break;
        case "config": {
          const report = await host.applyConfig(message.payload.value);
          link.send({ case: "configApplied", value: report });
          log(
            `config v${message.payload.value.version} ${report.applied ? "applied" : "rejected"} (${report.issues?.length ?? 0} issue(s))`,
          );
          break;
        }

        case "command": {
          const command = message.payload.value;
          answerCommand(command, host, link, delivery);
          break;
        }

        case "interactionResponse":
          host.handleInteractionResponse(message.payload.value);
          break;
        case "agentToolResult":
          host.handleAgentToolResult(message.payload.value, link);
          break;
        case "blobChunk":
          host.handleBlobChunk(message.payload.value);
          break;
        case "eventAck":
          // Give the socket a turn to buffer a burst before paying for the next FULL journal commit.
          await setImmediate();
          workerDiagnostics.record(
            106,
            await runtime.runPromise(applyAck(message.payload.value, link.takeBufferedAcks?.())),
          );
          break;
        case "drain":
          if (
            !link.welcome.isolatedEventIngest &&
            message.payload.value.reason === "redelivering events that failed to store"
          ) {
            const count = await runtime.runPromise(Journal.use((journal) => journal.holdPending()));
            log(
              `worker events deferred: count ${count} reason legacy_ingest_drain; update the gateway to resume delivery`,
            );
            workerDiagnostics.record(116, count);
          }

          drainDelayMs = message.payload.value.reconnectAfterMs;
          log(`gateway draining (${message.payload.value.reason}), reconnecting in ${drainDelayMs} ms`);
          break;
        default:
          break;
      }
    }
  } finally {
    clearInterval(heartbeat);
    workerTracing.close();
    host.detach(link);
    link.cancel?.();
    link.close();
    await closeJournalWindow(delivery)?.catch(() => {});
    await logs?.close();
  }

  return drainDelayMs === undefined ? {} : { drainDelayMs };
}

/** A parked lane can stay unsent for the whole connection; the reply then waits for the outbox retry. */
const ENDED_PUBLISH_WAIT_MS = 30_000;

function answerCommand(
  command: Command,
  host: WorkerHost,
  link: GatewayLink,
  delivery: ReturnType<typeof journalWindow>,
) {
  const tracing = workerTracing.command(command.kind.case);
  // Commands run concurrently (a long turn must not block an interrupt); results go back when ready.
  void host.handleCommand(command, link).then(async (result) => {
    tracing?.(!result?.ok);

    if (!result) return; // the worker is stopping: redelivered to the next process

    try {
      const unloading = result.ok && command.kind.case === "unloadThread" ? command.kind.value.threadId : undefined;

      if (unloading && !link.heldThreads?.has(unloading)) {
        if (delivery.hasUnsent(unloading)) await delivery.fill();

        if (delivery.hasUnsent(unloading))
          result = { commandId: command.commandId, errorCode: "THREAD_CLEANUP_PENDING" };
      }

      // The gateway ends a turn that is not running here. Its journaled end must reach the gateway first.
      const ended =
        !result.ok && result.errorCode === "TURN_NOT_RUNNING" && command.kind.case === "interruptTurn"
          ? command.kind.value.threadId
          : undefined;

      // A reply before the turn's real end could replace it. Without publication in time, send nothing: the gateway
      // redelivers the same command and the journal answers with the remembered result against a new watermark.
      if (
        ended &&
        !link.heldThreads?.has(ended) &&
        (await delivery.afterPublished(ended, AbortSignal.timeout(ENDED_PUBLISH_WAIT_MS))) === false
      )
        return;

      // The gateway registers preceding events for ingest before processing the unload or not-running result.
      await writeWorkerFrame(
        link,
        { case: "commandResult", value: result },
        unloading || ended ? { lane: "data" } : undefined,
      );
    } catch {
      // link closed: the gateway redelivers, the journal answers with the remembered result
    }
  });
}

function sessionHeartbeat(link: GatewayLink, host: WorkerHost, tick?: () => void) {
  return setInterval(
    () => {
      tick?.();

      try {
        link.send({
          case: "heartbeat",
          value: {
            runningTurns: host.runningTurns().length,
            state: host.updateDraining ? WorkerState.DRAINING : WorkerState.ACTIVE,
            memoryPressure: host.memoryPressure,
          },
        });
      } catch {
        link.close();
      }
    },
    (link.welcome.heartbeatIntervalSeconds || 15) * 1000,
  );
}

function pullDiagnostics(command: ui.DiagnosticsLogSourceCommand, link: GatewayLink, logs?: LogPullSource) {
  // Explicit exporter work yields independently of transcript ACK and heartbeat handling.
  if (logs)
    void logs
      .receive(command)
      .then((part) => {
        link.send({
          case: "diagnosticsLogReply",
          value: { session: command.session, requestId: command.requestId, part },
        });
      })
      .catch(() => {
        try {
          link.send({
            case: "diagnosticsLogReply",
            value: {
              session: command.session,
              requestId: command.requestId,
              part: create(ui.DiagnosticsLogPartSchema, { end: true }),
            },
          });
        } catch {
          /* Link closed. No journal/outbox retry for log payloads. */
        }
      });
}
