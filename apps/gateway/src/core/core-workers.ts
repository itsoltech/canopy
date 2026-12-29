import type { StartRecovery } from "../store/start-recovery.ts";
import { lockThreadsModule } from "../store/thread-module-admission.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { cancelStaleGenerations } from "./generation-cancellation.ts";
import { moduleDisabledMessage } from "../store/module-access.ts";
import { isSshPermission, SshPermissionConflict } from "../store/ssh-permission.ts";
import { Effect } from "effect";
import { create } from "@bufbuild/protobuf";
import { ui, type InteractionRequest } from "@canopy/contracts";
import { PROCESS_WATCHDOGS_CAPABILITY, WORKER_COLD_START } from "@canopy/domain/release/protocol";
import { PROJECT_SECRET_LEASES } from "@canopy/domain";
import { type WorkerConnection, createWorkerLink } from "../worker-link/index.ts";
import { coreRedeliver } from "./redeliver.ts";
import { coreState, describeError } from "./core-context.ts";
import { WORKER_RESTARTED } from "../store/worker-recovery.ts";
import { coreEndLostTurns } from "./core-work-loop.ts";
import type { GatewayCore } from "./core.ts";
import { coreReceiveBlob, coreSendBlob } from "./core-attachments.ts";
import { corePublishInteraction, coreSendAnswer } from "./core-interactions.ts";
import { coreSaveModels } from "./core-models.ts";
import { coreBackgroundFailure, coreBroadcastWorkers, coreLog, coreRun } from "./core-broadcast.ts";
import { offerWorkerRoutes } from "../network/workers.ts";
import { workerJournalWelcome } from "./bot-harness.ts";
import { WorkerIngestQueue } from "./worker-ingest-queue.ts";
import { syncWorkerThreadLifecycle } from "./worker-thread-lifecycle.ts";
import { offerWorkerStorage, completeWorkerStorage } from "./worker-storage.ts";
import { handleWorkerToolCall } from "./worker-tool-call.ts";
import { expireLocalAutomationLeases, finishLocalAutomation } from "./automation-leases.ts";
import { allowFullAccessPermission } from "./live-turn-permissions.ts";
import { coreIngest } from "./worker-ingest.ts";

export function createCoreWorkerLink(core: GatewayCore) {
  return createWorkerLink({
    onMessage: (connection, message) => core.diagnostics.workerMessage(connection, message),
    projectSecretDeliveryValue: (connection, delivery) => core.secrets.projectSecretDeliveryValue(connection, delivery),
    onBlobChunk: (connection, chunk) => coreReceiveBlob(core, connection, chunk),
    observeCommand: (kind) => core.diagnostics.command(kind),
    diagnosticsEnabled: () => core.diagnostics.collector.enabled,
    workerDiagnosticsEnabled: () => core.diagnostics.workerDiagnosticsEnabled,
    authenticate: (credential) => coreRun(core, (s) => s.authenticateWorker(credential)),
    welcome: (workerId, hello) => workerJournalWelcome(core, workerId, hello.journalId),
    config: async (workerId) => (await coreRun(core, (s) => s.workerConfig(workerId))) ?? undefined,
    onConnected: (connection) =>
      detachDatabaseScope(() => coreServe(core, connection)).catch((cause: unknown) => {
        coreLog(
          core,
          `worker ${connection.workerId} session failed: ${cause instanceof Error ? cause.message : "initialization failed"}`,
        );
        connection.close();
      }),
  });
}

// ------------------------------------------------------------------ workers

async function workerConnected(hostContext: GatewayCore, connection: WorkerConnection) {
  const { workerId } = connection;
  hostContext.accounts.connected(connection);
  hostContext.feeds.nudge();
  coreLog(hostContext, `worker ${workerId} connected`);
  // Re-read after registration to close the Welcome/config handshake's lifecycle race.
  await syncWorkerThreadLifecycle(hostContext, connection);
  offerWorkerRoutes(hostContext, connection);
  await offerWorkerStorage(hostContext, connection);
  await hostContext.environment
    .connected(workerId, connection.hello)
    .catch((cause: unknown) =>
      coreLog(hostContext, `environment of worker ${workerId} not synced: ${describeError(cause)}`),
    );
  await coreBroadcastWorkers(hostContext);
  void hostContext.worktrees.cleanup.tick(workerId);
  // A paused import continues on this worker (docs/import.md).
  void hostContext.imports.runner
    .tick(workerId)
    .catch(coreBackgroundFailure(hostContext, "Could not resume worker imports"));
  // A background copy waiting for this worker continues (docs/workspace-copy.md).
  void hostContext.copyJobs.tick();
  await hostContext.secrets.sync(workerId, true);
  // The outbox is read first: the turns started below (queued behind a lost one) are delivered once.
  await coreRedeliver(hostContext, workerId).catch((cause: unknown) =>
    coreLog(hostContext, `outbox of worker ${workerId} not redelivered: ${describeError(cause)}`),
  );

  // Turns it does not run (e.g. its process restarted) end here; the list is complete only with this capability.
  if (connection.hello.capabilities.includes("running_turns")) {
    await coreEndLostTurns(hostContext, {
      workerId,
      reason: WORKER_RESTARTED,
      keep: connection.hello.runningTurns,
    }).catch((cause: unknown) => {
      if (connection.hello.capabilities.includes(PROJECT_SECRET_LEASES)) throw cause;
      coreLog(hostContext, `lost turns of worker ${workerId} not ended: ${describeError(cause)}`);
    });
  }

  connection.projectSecretLeasesReady = true;
  await hostContext.secrets.syncProjectLeases(connection);

  if (connection.hello.capabilities.includes(PROCESS_WATCHDOGS_CAPABILITY)) {
    await hostContext.watchdogs
      .onWorkerConnected(workerId, connection.hello.activeWatchdogIds)
      .catch((cause: unknown) =>
        coreLog(hostContext, `watchdogs of worker ${workerId} not reconciled: ${describeError(cause)}`),
      );
  }
}

export async function coreServe(hostContext: GatewayCore, connection: WorkerConnection): Promise<void> {
  const { workerId } = connection;

  const epoch = await coreRun(hostContext, (s) =>
    s.workerConnected(workerId, hostContext[coreState].options.instanceId, connection.hello),
  );

  connection.registrationEpoch = epoch;
  const { queue: ingest, recover } = ingestQueue(hostContext, connection, epoch);

  try {
    await workerConnected(hostContext, connection);
    await recover();

    for await (const message of connection.messages) {
      switch (message.payload.case) {
        case "providerUsage":
          await hostContext.usage.report(connection, message.payload.value);
          break;
        case "networkRouteStatus":
          connection.networkRouteStatus = message.payload.value;
          await coreBroadcastWorkers(hostContext, "status", workerId);
          break;
        case "agentEnvironment":
          await hostContext.environment.report(connection, message.payload.value);
          break;
        case "gitHeads":
          await hostContext.worktrees.saveGitHeads(workerId, message.payload.value);
          break;
        case "threadSecretReceipt":
          await hostContext.secrets.receipt(connection, message.payload.value);
          break;
        case "threadEvent":
          await ingest.enqueue(connection.eventBatch(message.payload.value));
          break;
        case "configApplied": {
          const report = message.payload.value;
          await coreRun(hostContext, (s) => s.configApplied(workerId, report));

          if (report.applied) hostContext.accounts.applied(connection, report.version);
          await coreBroadcastWorkers(hostContext);
          await coreRedeliver(hostContext, workerId);
          break;
        }

        case "cliTools":
          await hostContext.cli.report(connection, message.payload.value);
          await hostContext.environment.connected(workerId, connection.hello, message.payload.value);
          break;
        case "agentToolsReport":
          await hostContext.agentTools.report(connection, message.payload.value);
          break;
        case "agentToolProgress":
          await hostContext.agentTools.progress(workerId, message.payload.value);
          break;
        case "cliInstallProgress":
          await hostContext.cli.progress(connection, message.payload.value);
          break;
        case "modelCatalog": {
          const catalog = message.payload.value;
          await coreSaveModels(hostContext, workerId, catalog.configVersion, catalog.profiles);
          break;
        }

        case "interactionRequest":
          await workerInteraction(hostContext, connection, message.payload.value);
          break;
        case "agentToolCall":
          void handleWorkerToolCall(hostContext, connection, message.payload.value);
          break;
        case "localAutomationFinished":
          finishLocalAutomation(hostContext, connection, message.payload.value.callId);
          break;
        case "watchdogEvent":
          await hostContext.watchdogs.onWorkerEvent(workerId, message.payload.value);
          break;

        case "heartbeat": {
          const pressure = message.payload.value.memoryPressure;

          if (pressure !== undefined && pressure !== connection.memoryPressure) {
            connection.memoryPressure = pressure;
            void coreBroadcastWorkers(hostContext, "workers", workerId).catch(
              coreBackgroundFailure(hostContext, "Could not publish worker memory pressure"),
            );
          }

          expireLocalAutomationLeases(hostContext, connection, Date.now());
          await cancelStaleGenerations(hostContext, [connection]);
          await coreRun(hostContext, (s) => s.workerSeen(workerId, epoch));
          await coreRedeliver(hostContext, workerId);
          await offerWorkerStorage(hostContext, connection);
          offerWorkerRoutes(hostContext, connection);
          break;
        }

        case "threadStorageCleanup":
          completeWorkerStorage(connection, message.payload.value);
          break;
        case "fetchBlob":
          void coreSendBlob(hostContext, connection, message.payload.value);
          break;
        default:
          break;
      }
    }
  } catch (error) {
    coreLog(hostContext, `worker ${workerId} stream failed: ${describeError(error)}`);
  } finally {
    await coreRun(hostContext, (s) => s.workerDisconnected(workerId, epoch)).catch(
      coreBackgroundFailure(hostContext, "Could not record the worker disconnect"),
    );
    await ingest.finished();
    hostContext.feeds.nudge();
    coreLog(hostContext, `worker ${workerId} disconnected`);
    await coreBroadcastWorkers(hostContext).catch(
      coreBackgroundFailure(hostContext, "Could not broadcast the worker disconnect"),
    );
  }
}

async function workerInteraction(core: GatewayCore, connection: WorkerConnection, request: InteractionRequest) {
  const thread = await coreRun(core, (s) => s.thread(request.threadId));

  if (thread.worker_id !== connection.workerId) return;

  const actions = core[coreState].actions;

  const interaction = await actions.transaction(async () => {
    const enabled = await actions.run(lockThreadsModule(thread.owner_user_id));

    if (!enabled) return { error: moduleDisabledMessage("threads") };

    return coreRun(core, (s) =>
      s.recordInteraction(request).pipe(
        Effect.catchIf(
          (error) => error instanceof SshPermissionConflict,
          (error) => Effect.succeed({ error: error.message }),
        ),
      ),
    );
  });

  if ("error" in interaction) {
    coreSendAnswer(
      core,
      connection,
      create(ui.AnswerInteractionRequestSchema, {
        requestId: request.requestId,
        cancelled: true,
        message: interaction.error,
      }),
    );

    return;
  }

  await corePublishInteraction(core, interaction);

  // The direct owner response is the only delivery. A racing answer must not be replayed as a cancellation.
  if (isSshPermission(interaction) && interaction.status === "pending") return;

  await allowFullAccessPermission(core, interaction);

  const answered = await coreRun(core, (s) =>
    s.interactionAnswer(interaction.requestId, { threadId: request.threadId, workerId: connection.workerId }),
  );

  if (!answered) return core.bus.onInteraction(interaction);

  // coreAnswer sends decisions made during publication, including automatic approvals.
  // Replay only a decision that predated this request, or acknowledge expiry or a stopped delegation.
  if (interaction.status !== "pending" || answered.cancelledByGateway)
    coreSendAnswer(core, connection, answered.answer, answered.attachments);
}

export { coreIngest };

function ingestQueue(host: GatewayCore, connection: WorkerConnection, epoch: bigint) {
  const { hello, workerId } = connection;
  const pending = new Map<string, StartRecovery>();
  const link = { epoch, journalId: hello.journalId, cold: hello.capabilities.includes(WORKER_COLD_START) };

  async function settle(start: StartRecovery) {
    if (!connection.isOpen || host.link.connections.get(workerId) !== connection) return;

    const reason =
      start.candidate.status === "completed"
        ? WORKER_RESTARTED
        : "Canopy couldn’t confirm the result. Check the work before retrying.";

    await coreEndLostTurns(host, { workerId, start, reason });
  }

  async function recover() {
    if (!hello.capabilities.includes("running_turns")) return;
    const candidates = await coreRun(host, (store) => store.recoveryStarts(workerId, link));

    if (!candidates.length) return;

    const running = new Set(
      hello.runningTurns.flatMap(({ threadId, turnId }) => [threadId.toLowerCase(), turnId.toLowerCase()]),
    );

    const replay = new Map(hello.threads.map(({ threadId, lastSeq }) => [threadId.toLowerCase(), lastSeq]));

    for (const candidate of candidates) {
      if (running.has(candidate.thread_id) || running.has(candidate.id)) continue;
      const through = replay.get(candidate.thread_id) ?? 0n;
      const start = { ...link, candidate, through };

      if (through > BigInt(candidate.acked)) pending.set(candidate.thread_id, start);
      else await settle(start);
    }
  }

  const queue = new WorkerIngestQueue(connection, async (events, fallback) => {
    const failure = await coreIngest(host, connection, events, fallback);
    // Only recheck the original command, after the last journal entry advertised at startup.
    const last = events.at(-1);
    const candidate = last && pending.get(last.threadId.toLowerCase());

    if (!failure && last && candidate && last.journalSeq >= candidate.through) {
      pending.delete(last.threadId.toLowerCase());
      await settle(candidate).catch(coreBackgroundFailure(host, "Could not reconcile a turn start"));
    }

    return failure;
  });

  return { recover, queue };
}
