import { admitBotCommandDelivery } from "./bot-command-dispatch.ts";
import { withoutOperationHistory } from "@canopy/domain/bot-operation-history";
import { runDetachedDatabaseExit } from "../database-runner.ts";
import { recordCommandResult } from "./command-result.ts";
import { recordPrepared, switchCapabilityRefusal } from "./provider-switch-dispatch.ts";
import { stopLegacyThreadWork } from "./legacy-thread-cleanup.ts";
import { coreSettings } from "./core-settings.ts";
import { hasDeviceSharing } from "./device-sharing.ts";
import { create, toJson, type MessageInitShape } from "@bufbuild/protobuf";
import {
  BOT_READ_ATTACHMENT_TOOL,
  SHELL_INPUT_CAPABILITY,
  SHELL_INPUT_TIMEOUT_MS,
  startsWorkerWork,
  WORKER_MEMORY_PRESSURE,
} from "@canopy/domain";
import {
  BOT_CONVERSATION_RECOVERY_CAPABILITY,
  BOT_OPERATION_RECOVERY_CAPABILITY,
  STEER_ATTACHMENTS_CAPABILITY,
  THREAD_REWIND_CAPABILITY,
  THREAD_PROVIDER_SWITCH_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { CommandResultSchema, CommandSchema, type Command, type CommandResult } from "@canopy/contracts";
import { AgentBusStore, GatewayStore, SteerStore } from "../store/index.ts";
import { BotStore } from "../bots/store.ts";
import { Cause, Effect, Exit } from "effect";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreState, SETTLE_TURN_ENDED } from "./core-context.ts";
import { coreEndLostTurns, coreSettle } from "./core-work-loop.ts";
import { commandThreadSpec, threadCommandCheck } from "./thread-sandbox.ts";
import { fullAccessRefusal } from "./full-access.ts";
import { serviceTierRefusal } from "./service-tier-compatibility.ts";
import { advisorReviewDispatch } from "./advisor-review-dispatch.ts";
import type { GatewayCore } from "./core.ts";
import { coreSteerAnswered } from "./core-messages.ts";
import { coreBroadcastThread, coreBroadcastTurn, coreLog, coreRun } from "./core-broadcast.ts";
import { coreBroadcastGoal, coreGoalAnswered, coreGoals } from "./core-goals.ts";
import { sendWithHabitContext, type OutboundKind } from "../memory/habit-context-dispatch.ts";

const MODULE_COMMANDS = new Set([
  "prepareThreadProvider",
  "createThread",
  "startTurn",
  "steerTurn",
  "setGoal",
  "rewindThread",
]);

const NEW_THREAD_WORK = new Set(["prepareThreadProvider", "createThread", "startTurn", "setGoal", "rewindThread"]);
// ------------------------------------------------------------------ commands

export async function coreDispatch(
  hostContext: GatewayCore,
  workerId: string,
  command: MessageInitShape<typeof CommandSchema>,
  meta: { threadId?: string; turnId?: string; ttlSeconds: number; steerId?: string },
): Promise<void> {
  const enqueue = GatewayStore.use((s) =>
    s.enqueueCommand({
      workerId,
      command,
      ttlSeconds: meta.ttlSeconds,
      ...(meta.threadId && { threadId: meta.threadId }),
      ...(meta.turnId && { turnId: meta.turnId }),
    }),
  );

  const steerId = meta.steerId;

  const stored = await hostContext[coreState].actions.run(
    steerId ? SteerStore.use((s) => s.whilePending(steerId, enqueue)) : enqueue,
  );

  if (!stored) return;

  if (
    hostContext[coreState].actions.defer(() => {
      void coreDeliver(hostContext, workerId, stored);
    })
  )
    return;

  void coreDeliver(hostContext, workerId, stored);
}

/** Sends a stored command when the worker is online; offline commands wait in the outbox. */
export async function coreDeliver(hostContext: GatewayCore, workerId: string, command: Command): Promise<void> {
  const state = hostContext[coreState];

  if (state.actions.defer(() => coreDeliver(hostContext, workerId, command))) return;
  state.commandDeliveries++;

  // Callers detach delivery. Observe the whole job, including SQL before dispatch and after the ACK,
  // so disposing the gateway runtime cannot turn interruption into an unhandled promise rejection.
  const exit = await runDetachedDatabaseExit(
    state.options.runtime,
    Effect.gen(function* () {
      let next: Command | undefined = command;

      while (next) {
        const current: Command = next;

        if (current.kind.case === "switchThreadBranch" || current.kind.case === "pullThreadOrigin") {
          yield* Effect.promise(() => hostContext.worktrees.reconcileCheckout(workerId, current));

          return;
        }

        next = yield* Effect.promise(() => deliverCommand(hostContext, workerId, current));

        if (next) yield* Effect.sleep("1 second");
      }
    }),
  ).finally(() => {
    state.commandDeliveries--;
  });

  if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
    coreLog(hostContext, `command ${command.kind.case ?? "unknown"}: delivery or result handling failed`);
}

function sendWorkerCommand(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  command: Command,
  kind: OutboundKind,
  shell: boolean,
  sandboxReport: WorkerConnection["sandboxConfigReport"],
) {
  const timeout = shell ? SHELL_INPUT_TIMEOUT_MS + 60_000 : (hostContext[coreState].options.commandTimeoutMs ?? 60_000);

  return sendWithHabitContext(hostContext, connection, command.commandId, kind, (outbound) => {
    const profiled =
      (outbound.case === "createThread" || outbound.case === "startTurn") && outbound.value.profiledThread;

    const send = () => {
      if (hostContext.updates.draining && NEW_THREAD_WORK.has(outbound.case)) return;

      if (
        profiled &&
        (connection.sandboxConfigReport !== sandboxReport ||
          hostContext.link.connections.get(connection.workerId) !== connection)
      )
        return;

      const workerKind = compatibleWorkerKind(outbound, connection.hello.capabilities);

      // The worker can defer between heartbeats. Like a lost ACK, this leaves the same command in the outbox.
      const sending =
        workerKind.case === "runBotTurn"
          ? connection.sendBotCommand(workerKind, timeout, command.commandId, () =>
              admitBotCommandDelivery(hostContext, command),
            )
          : connection.sendCommand(workerKind, timeout, command.commandId);

      const ack = sending
        .then((result) =>
          !result.ok && result.errorCode === WORKER_MEMORY_PRESSURE && startsWorkerWork(command.kind)
            ? undefined
            : result,
        )
        .catch(() => undefined);

      return { ack };
    };

    // Commit the outbox handoff under its module fence. Release the lock before waiting for the ACK.
    return MODULE_COMMANDS.has(kind.case) ? coreRun(hostContext, (s) => s.sendPending(command, send)) : send();
  });
}

function compatibleWorkerKind(kind: OutboundKind, capabilities: readonly string[]): OutboundKind {
  // Older outbox entries carry the message's speed. Steering inherits the active turn's settings.
  if (kind.case === "steerTurn" && kind.value.serviceTier)
    return { case: kind.case, value: { ...kind.value, serviceTier: "" } };

  // Older workers cannot invalidate their native session after reading scoped history.
  if (kind.case === "runBotTurn") {
    const history = capabilities.includes(BOT_CONVERSATION_RECOVERY_CAPABILITY);
    const operations = capabilities.includes(BOT_OPERATION_RECOVERY_CAPABILITY);

    if (history && operations) return kind;
    const session = kind.value.sharedSession;

    return {
      case: kind.case,
      value: {
        ...kind.value,
        ...(!operations &&
          session && {
            sharedSession: {
              ...session,
              configurationKey: session.configurationKey + "/without-operation-recovery",
              continuityKey: session.continuityKey && session.continuityKey + "/without-operation-recovery",
            },
          }),
        ...(kind.value.configurationKey.includes("/operations/") &&
          !operations && { historyJson: withoutOperationHistory(kind.value.historyJson) }),
        tools: kind.value.tools.filter(
          ({ name }) =>
            (history || (name !== BOT_READ_ATTACHMENT_TOOL && name !== "read_conversation_history")) &&
            (operations || name !== "read_bot_operation"),
        ),
      },
    };
  }

  return kind;
}

// A previous connection may already have applied the rewind. Wait for a worker that can return its binding receipt.
function awaitingRewindWorker(command: Command, connection: WorkerConnection) {
  const kind = command.kind;

  return (
    kind.case === "rewindThread" &&
    Boolean(kind.value.expectedProviderBindingId) &&
    !connection.hello.capabilities.includes(THREAD_PROVIDER_SWITCH_CAPABILITY)
  );
}

async function deliverCommand(
  hostContext: GatewayCore,
  workerId: string,
  command: Command,
): Promise<Command | undefined> {
  const connection = hostContext.link.connections.get(workerId);

  const kind = command.kind;

  if (!connection?.isOpen || !kind.case || (connection.memoryPressure && startsWorkerWork(kind))) return;

  if (awaitingRewindWorker(command, connection)) return;

  if (hostContext.updates.draining && NEW_THREAD_WORK.has(kind.case)) return;

  if (lifecycleCommand(command) && !(await coreRun(hostContext, (s) => s.commandDispatchable(command.commandId))))
    return;

  if (
    command.kind.case === "startTurn" &&
    !(await coreRun(hostContext, (s) => s.turnStartDispatchable(command.commandId)))
  )
    return;

  if (!botCommandSupported(command, connection.hello.capabilities)) {
    // The turn's gateway may not hold this connection: it learns from the command why the turn cannot start.
    const epoch = connection.registrationEpoch;

    if (command.kind.case === "runBotTurn" && epoch !== undefined)
      await hostContext[coreState].actions.run(
        BotStore.use((s) => s.refuseBotCommand(command.commandId, workerId, epoch)),
      );

    return;
  }

  let legacyThrough: string | false | undefined;
  let result = capabilityRefusal(connection.hello.capabilities, command);

  try {
    if (kind.case === "unloadThread")
      legacyThrough = await stopLegacyThreadWork(hostContext, connection, command.commandId);

    if (legacyThrough === false) return connection.isOpen ? command : undefined;

    if (!result) await prepareThreadTools(hostContext, workerId, command);

    const checked = await threadCommandCheck(hostContext, connection, command);
    const sandboxReport = connection.sandboxConfigReport;

    if (checked === false) return;
    result ??= checked;

    if (hostContext[coreState].options.relocation?.draining && NEW_THREAD_WORK.has(kind.case)) return;

    const shell =
      (command.kind.case === "startTurn" || command.kind.case === "steerTurn") &&
      command.kind.value.input?.shellCommand !== undefined;

    if (
      command.kind.case === "steerTurn" &&
      command.kind.value.input?.attachments.length &&
      !connection.hello.capabilities.includes(STEER_ATTACHMENTS_CAPABILITY)
    )
      result = create(CommandResultSchema, {
        commandId: command.commandId,
        errorCode: "STEER_ATTACHMENTS_UNSUPPORTED",
        errorMessage:
          "This worker cannot steer messages with files yet. The message stays queued. Update the worker to steer files.",
      });

    if (shell && !connection.hello.capabilities.includes(SHELL_INPUT_CAPABILITY))
      result ??= create(CommandResultSchema, {
        commandId: command.commandId,
        errorCode: "SHELL_UNSUPPORTED",
        errorMessage: "This worker cannot run composer shell commands. Update the worker, then send a new message.",
      });

    const advisor = advisorReviewDispatch(connection.hello.capabilities, command.commandId, kind);

    if (advisor.refusal && (!connection.isOpen || hostContext.link.connections.get(workerId) !== connection)) return;
    result ??= advisor.refusal;

    if (!result) {
      const sent = await sendWorkerCommand(hostContext, connection, command, advisor.kind, shell, sandboxReport);

      if (!sent) return;
      result = await sent.ack;

      if (!result) return kind.case === "unloadThread" && connection.isOpen ? command : undefined;
    }
  } catch {
    // A slow cleanup must keep retrying while online, or a reopen would wait for a reconnect to progress.
    return command.kind.case === "unloadThread" && connection.isOpen ? command : undefined;
  }

  // A lifecycle transition can supersede inputs while their worker ACK is in flight.
  if (lifecycleCommand(command) && !(await coreRun(hostContext, (s) => s.commandDispatchable(command.commandId))))
    return;

  // The worker queues its thread events before the unload reply. Finish cleanup after the gateway commits them,
  // including native goal turns that had no gateway turn ID when Threads was disabled.
  if (result.ok && kind.case === "unloadThread" && connection.hasUnpersistedEvents(kind.value.threadId)) return command;

  // Cleanup failures are transient; the worker must not cache this result as a final ACK.
  if (!result.ok && command.kind.case === "unloadThread" && result.errorCode === "THREAD_CLEANUP_PENDING")
    return command;

  // Older workers remember this rejection as a final command result. A fresh command id is necessary;
  // the turn id stays the same so notes and every platform source keep their durable delivery identity.
  if (
    !result.ok &&
    command.kind.case === "startTurn" &&
    (result.errorCode === "TURN_ALREADY_RUNNING" ||
      result.errorCode === "THREAD_CLEANUP_PENDING" ||
      (["THREAD_ERROR", "HARNESS_ERROR"].includes(result.errorCode) &&
        /^(?:a turn of this thread is already running|Grok turn already running)$/i.test(result.errorMessage)))
  ) {
    const retry = await coreRun(hostContext, (s) =>
      s.retryTurnStart(command.commandId, toJson(CommandResultSchema, result)),
    );

    if (retry) {
      hostContext.diagnostics.collector.measure(44, 1);
      coreLog(
        hostContext,
        `turn_start_requeued thread=${commandThreadSpec(command)?.threadId ?? ""} turn=${command.kind.value.turnId}`,
      );
    }

    return retry;
  }

  if (command.kind.case === "prepareThreadProvider") return recordPrepared(hostContext, connection, command, result);

  if (command.kind.case === "rewindThread") {
    const completed = await coreRun(hostContext, (s) => s.completeRewind(command.commandId, result));

    if (completed) {
      for (const turnId of completed.turns) await coreBroadcastTurn(hostContext, completed.threadId, turnId);
      await coreBroadcastThread(hostContext, completed.threadId);
    }

    return;
  }

  const recorded = await recordCommandResult(hostContext, command, result, legacyThrough);

  if (!recorded) return legacyThrough !== undefined && connection.isOpen ? command : undefined;

  if (command.kind.case === "steerTurn") {
    await coreSteerAnswered(hostContext, command.kind.value.threadId, command.kind.value.inputId, result);

    return;
  }

  if (command.kind.case === "setGoal") {
    await coreGoalAnswered(hostContext, command.kind.value, result);

    return;
  }

  if (result.ok && command.kind.case === "unloadThread")
    await resumeAfterUnload(hostContext, command.kind.value.threadId);

  if (result.ok) return;

  await commandFailed(hostContext, workerId, command, result);

  return undefined;
}

function capabilityRefusal(capabilities: readonly string[], command: Command): CommandResult | undefined {
  if (command.kind.case === "rewindThread" && !capabilities.includes(THREAD_REWIND_CAPABILITY))
    return create(CommandResultSchema, {
      commandId: command.commandId,
      errorCode: "REWIND_UNSUPPORTED",
      errorMessage: "Update this thread's worker to use Edit from here.",
    });

  return (
    switchCapabilityRefusal(capabilities, command) ??
    fullAccessRefusal(capabilities, command) ??
    serviceTierRefusal(capabilities, command)
  );
}

function botCommandSupported(command: Command, capabilities: readonly string[]): boolean {
  if (command.kind.case !== "runBotTurn") return true;
  const input = command.kind.value;

  if (!capabilities.includes("bot_harness_v1")) return false;

  if (input.conversationId && !capabilities.includes("bot_conversations_v1")) return false;
  const attachments = [...input.attachments, ...input.historyAttachments];

  return (
    !attachments.length ||
    capabilities.includes(attachments.some((a) => a.kind !== "image") ? "bot_files_v1" : "bot_images_v1")
  );
}

function lifecycleCommand(command: Command): boolean {
  return ["prepareThreadProvider", "createThread", "startTurn", "steerTurn", "setGoal", "unloadThread"].includes(
    command.kind.case ?? "",
  );
}

async function resumeAfterUnload(core: GatewayCore, threadId: string): Promise<void> {
  await core.secrets.syncThread(threadId);
  await core.pump(threadId);
}

async function prepareThreadTools(core: GatewayCore, workerId: string, command: Command): Promise<void> {
  if (command.kind.case !== "createThread" && command.kind.case !== "startTurn") return;
  const spec = commandThreadSpec(command);

  if (!spec) return;
  const thread = await coreRun(core, (s) => s.thread(spec.threadId));
  spec.projectSecretsConfigured = thread.project_secrets_configured ?? false;
  spec.connectorTools = await core.connectors.tools(thread.owner_user_id, { projectId: thread.project_id, workerId });
  [spec.localMcpTools, spec.remoteDeviceTools] = await Promise.all([
    core.agentTools.readyTools(workerId),
    hasDeviceSharing(core, workerId, thread.project_id),
  ]);
  spec.agentToolDefaults = (await coreSettings(core, (s) => s.user(thread.owner_user_id))).agentToolDefaults;
}

async function commandFailed(
  hostContext: GatewayCore,
  workerId: string,
  command: Command,
  result: CommandResult,
): Promise<void> {
  const reason = result.errorMessage || result.errorCode;

  switch (command.kind.case) {
    case "createThread": {
      const threadId = commandThreadSpec(command)?.threadId ?? "";
      await coreRun(hostContext, (s) => s.setThreadStatus(threadId, "failed", `${result.errorCode}: ${reason}`));
      await coreBroadcastThread(hostContext, threadId);

      const failed = await hostContext[coreState].actions.run(
        AgentBusStore.use((s) =>
          s.failQueuedTurns(threadId, `the thread could not be created: ${result.errorCode}: ${reason}`),
        ),
      );

      for (const turnId of failed) {
        await coreBroadcastTurn(hostContext, threadId, turnId);
        await hostContext.bus.onTurnFinished(turnId);
      }

      break;
    }

    case "startTurn": {
      const { turnId } = command.kind.value;
      const threadId = commandThreadSpec(command)?.threadId ?? "";
      await coreBroadcastTurn(hostContext, threadId, turnId);
      await coreBroadcastThread(hostContext, threadId);
      const settled = await coreSettle(hostContext, threadId, SETTLE_TURN_ENDED);

      // When the turn never started, there may be nothing for settle to clean up and wake the queue.
      if (threadId && !settled) await hostContext.pump(threadId);

      // The request still says what the work is, also when its turn did not start.
      hostContext.worktrees.nameBranchAfterTurn(threadId);

      // A Claude /goal turn: the goal shows why it did not start.
      if (await coreGoals(hostContext, (s) => s.turnFailed(turnId, `${result.errorCode}: ${reason}`)))
        await coreBroadcastGoal(hostContext, threadId);
      await hostContext.bus.onTurnFinished(turnId);
      break;
    }

    case "interruptTurn": {
      // The turn is not running there (e.g. it died with the previous worker process): it ends here.
      const { threadId, turnId } = command.kind.value;

      if (result.errorCode !== "TURN_NOT_RUNNING" && !/turn is not running/i.test(result.errorMessage)) {
        coreLog(hostContext, `interrupt of ${threadId} failed on ${workerId}: ${reason}`);
        break;
      }

      await coreEndLostTurns(hostContext, {
        workerId,
        reason: "the turn was no longer running on the worker",
        turnIds: [turnId],
      });
      break;
    }

    default:
      coreLog(hostContext, `command ${command.kind.case} failed on ${workerId}: ${reason}`);
  }
}
