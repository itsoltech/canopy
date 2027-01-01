import { resumePolicyQueue } from "../store/policy-pause.ts";
import { saveAdvisorReviewNotice } from "../store/start-turn-failure.ts";
import { queueFreshSession, withProviderSwitchStart } from "../store/provider-switch-admission.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { closeGatewaySteps } from "../shutdown.ts";
import { stopThreadWatchRevisions } from "../thread-watch-revisions.ts";
import { create } from "@bufbuild/protobuf";
import { ui, type Command } from "@canopy/contracts";
import { Effect } from "effect";
import { joinNotes } from "@canopy/domain";
import { mentionsToJson } from "../store/mentions.ts";
import { GatewayStore, GoalStore, Ingest, QueueStore, type ThreadRow, type TurnRow } from "../store/index.ts";
import { queuedTurnSettings, turnStartContext } from "./turn-start-settings.ts";
import { expireProviderSwitch } from "../store/provider-switch-expiry.ts";
import { matchesQueuedProvider } from "../store/provider-switch-intent.ts";
import { resumeProviderGoal } from "./provider-goal.ts";
import { advanceProviderSwitch } from "./provider-switch-dispatch.ts";
import { coreBroadcastGoal } from "./core-goals.ts";
import { coreDeliver } from "./core-commands.ts";
import {
  coreState,
  describeError,
  SETTLE_SWEEP,
  SETTLE_TURN_ENDED,
  SWEEP_INTERVAL_MS,
  SWEEP_STALE_SECONDS,
  TTL,
  violates,
} from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { corePublishInteraction } from "./core-interactions.ts";
import { corePublishSteer, coreQueueSteer, coreSteers } from "./core-messages.ts";
import { coreProfileModels } from "./core-models.ts";
import { queueAdmissionState, resumeModuleGoal, pumpResumedThreads } from "./thread-module-runtime.ts";
import { recoverThreadCreation } from "./thread-creation-recovery.ts";
import { cancelStaleWorkerRecovery } from "../store/worker-recovery.ts";
import { checkQuotaAdmission } from "../store/quota-recovery.ts";
import { startTurnCommand } from "./turn-start-command.ts";
import { takeBranchNote } from "../store/thread-branches.ts";
import { recordTurnModelChange } from "../store/turn-model-change.ts";
import { admitAdvisorFollowup } from "../store/advisor-followup.ts";
import type { StoredEvent } from "../store/ingest.ts";
import { coreBroadcastThread, coreBroadcastTurn, coreLog, coreRun } from "./core-broadcast.ts";
import { threadRepairs } from "./thread-repairs.ts";

/** Turns that no longer run on their worker end as interrupted; the threads go on with what is queued. */
export async function coreEndLostTurns(
  hostContext: GatewayCore,
  input: Parameters<GatewayStore["Service"]["endLostTurns"]>[0],
): Promise<void> {
  const { turns, interactions, notices, requeued } = await coreRun(hostContext, (s) => s.endLostTurns(input));

  if (requeued) {
    await coreBroadcastTurn(hostContext, requeued.threadId, requeued.turnId);
    await coreBroadcastThread(hostContext, requeued.threadId);
    await hostContext.pump(requeued.threadId);
  }

  for (const notice of notices) publishStoredEvent(hostContext, notice.threadId, notice);

  for (const interaction of interactions) {
    await corePublishInteraction(hostContext, interaction);
  }

  for (const { threadId, turnId } of turns) {
    coreLog(hostContext, `turn ${turnId} of thread ${threadId} ended: ${input.reason}`);
    await coreBroadcastTurn(hostContext, threadId, turnId, "finished");

    for (const steer of await coreSteers(hostContext, (s) => s.ofThread(threadId)))
      if (steer.turn_id === turnId && steer.status === "dropped") await corePublishSteer(hostContext, steer.id);
  }

  for (const threadId of new Set(turns.map((t) => t.threadId))) {
    await coreSettle(hostContext, threadId, `${SETTLE_TURN_ENDED} (${input.reason})`, { publishThread: false });
    await coreBroadcastThread(hostContext, threadId);
    await hostContext.pump(threadId);
  }

  for (const { turnId } of turns) await hostContext.bus.onTurnFinished(turnId);
}

/**
 * The safety net behind every turn end (Ingest.settle): items a finished turn left open end as interrupted
 * (published like worker events), its pending interactions expire, a thread that only looks busy or broken is
 * idle again and its queue moves on.
 */
export async function coreSettle(
  hostContext: GatewayCore,
  threadId: string,
  reason: string,
  options: { publishThread?: boolean; staleSeconds?: number } = {},
): Promise<boolean> {
  if (!threadId) return false;

  const settled = await hostContext[coreState].actions.run(Ingest.use((i) => i.settle(threadId, reason, options)));

  const expired = await coreRun(hostContext, (s) => s.expireEndedInteractions(threadId));

  for (const stored of settled.stored) publishStoredEvent(hostContext, threadId, stored);

  for (const interaction of expired) {
    await corePublishInteraction(hostContext, interaction);
  }

  const undelivered = await coreSteers(hostContext, (s) => s.dropped(threadId));
  const changed = settled.stored.length > 0 || expired.length > 0 || settled.threadChanged || undelivered.length > 0;

  if (changed)
    coreLog(
      hostContext,
      `thread ${threadId} settled: ${settled.stored.length} item(s), ${expired.length} interaction(s), ${undelivered.length} undelivered steer(s)${settled.threadChanged ? ", idle again" : ""} (${reason})`,
    );

  if (changed && options.publishThread !== false) {
    await coreBroadcastThread(hostContext, threadId);
    await hostContext.pump(threadId);
  }

  return changed;
}

export function publishStoredEvent(
  core: GatewayCore,
  threadId: string,
  { seq, event }: Pick<StoredEvent, "seq" | "event">,
) {
  core.hub.publishThread(threadId, create(ui.ThreadUpdateSchema, { change: { case: "event", value: { seq, event } } }));
}

function deferUpdatePump(core: GatewayCore, threadId: string): boolean {
  if (!core.updates.draining) return false;
  core[coreState].updateDeferred.add(threadId);

  return true;
}

/** Shared admission path, also used inside the transaction accepting a user message. */
export async function corePumpQueued(hostContext: GatewayCore, threadId: string): Promise<void> {
  if (hostContext[coreState].options.relocation?.draining || deferUpdatePump(hostContext, threadId)) return;
  const state = await queueAdmissionState(hostContext, threadId);

  if (!state) return;

  if (state.expired_switch) {
    const { actions, options } = hostContext[coreState];
    const expired = await actions.run(expireProviderSwitch(threadId, options.userId));

    if (expired) {
      await coreBroadcastGoal(hostContext, threadId);
      await coreBroadcastTurn(hostContext, threadId, expired, "finished");
      await coreBroadcastThread(hostContext, threadId);
    }
  }

  if (!state.policy_paused_turn_id && state.resume_goal)
    await resumeModuleGoal(hostContext, await coreRun(hostContext, (s) => s.thread(threadId)));

  if (!state.policy_paused_turn_id && state.provider_goal) await resumeProviderGoal(hostContext, threadId);

  if (!state.provider_thread_id) {
    await recoverThreadCreation(hostContext, threadId);

    return;
  }

  // Steers that never joined their turn run next (in order, before anything queued after them).
  for (const steerId of await coreSteers(hostContext, (s) => s.dropped(threadId)))
    await coreQueueSteer(hostContext, steerId, "");

  // The user may reorder or edit the queue meanwhile: the head starts only as read, else it is read again.
  for (let attempt = 0; attempt < 5; attempt++) {
    if (hostContext[coreState].options.relocation?.draining || deferUpdatePump(hostContext, threadId)) return;
    const turn = await coreRun(hostContext, (s) => s.nextTurn(threadId));

    if (!turn) return;
    const thread = await coreRun(hostContext, (s) => s.thread(threadId));

    if (!thread.worker_id) return;

    if (await coreStartTurn(hostContext, thread, turn)) return;
  }

  coreLog(hostContext, `thread ${threadId}: the queue kept changing, its head was not started`);
}

function applyBranchNote(threadId: string, turn: TurnRow, command: Command, note: string | undefined) {
  if (!note || command.kind.case !== "startTurn" || !command.kind.value.input) return Effect.void;
  const input = command.kind.value.input;
  const prefix = `${note}\n\n`;
  input.contextNote = joinNotes(note, turn.input.note ?? "");
  input.text = prefix + input.text;

  for (const mention of input.mentions) {
    mention.start += prefix.length;
    mention.end += prefix.length;
  }

  return takeBranchNote(threadId, turn.id, {
    text: turn.input.playfulHint ? prefix + (turn.input.text ?? "") : input.text,
    note: joinNotes(note, turn.input.note ?? ""),
    branchNote: note,
    message: turn.input.message ?? turn.input.text ?? "",
    delivered: mentionsToJson(input.mentions),
  });
}

/** StartTurn for the queue's head, only while it still is the head as read (QueueStore.whileHead). */
async function coreStartTurn(hostContext: GatewayCore, thread: ThreadRow, turn: TurnRow): Promise<boolean> {
  const threadId = thread.id;
  const workerId = thread.worker_id ?? "";
  const waiting = await advanceProviderSwitch(hostContext, thread, turn);

  if (waiting !== undefined) return waiting;
  const models = (await coreProfileModels(hostContext, { thread })).models;

  let stored: { command: Command; change: Effect.Success<ReturnType<typeof recordTurnModelChange>> } | undefined;
  let consumedReports: string[] = [];
  let rejected = false;
  let rejectedGoal = false;
  let quotaWaiting = false;
  let advisorNotice: StoredEvent | undefined;

  try {
    stored = await hostContext[coreState].actions.run(
      QueueStore.use((q) =>
        q.whileHead(
          { ownerUserId: thread.owner_user_id, threadId, turnId: turn.id, revision: turn.revision ?? 0 },
          GatewayStore.use((s) =>
            Effect.gen(function* () {
              // Read context under the admission lock: a branch switch may have completed while this turn queued.
              const current = yield* s.thread(threadId);

              if (
                thread.provider_binding_id !== current.provider_binding_id ||
                thread.provider !== current.provider ||
                thread.provider_profile_id !== current.provider_profile_id
              )
                return;
              const spec = s.threadSpec(current);

              if (!matchesQueuedProvider(current, turn.input.providerSelection)) {
                yield* s.failTurn(
                  turn.id,
                  "The queued provider change did not take effect. Resend this message on the selected agent.",
                  "platform",
                  "PROVIDER_SWITCH_FAILED",
                );
                rejected = true;

                return;
              }

              if (turn.trigger === "recovery" && turn.resumes_turn_id) {
                spec.model = turn.model ?? "";
                spec.serviceTier = turn.service_tier ?? "";
              }

              const admission = yield* checkStartAdmission(hostContext, current, turn);
              quotaWaiting = admission === "waiting";
              rejected = admission === "cancelled";

              if (quotaWaiting || rejected) return;
              const inputTurn = yield* admitAdvisorFollowup(turn);

              const settings = queuedTurnSettings(current, spec, inputTurn, models);
              const { model, effort, serviceTier, threadPermissionMode, permissionMode, problem, code } = settings;

              if (problem) {
                yield* s.failTurn(turn.id, problem, "platform", code);

                if (turn.trigger === "advisor_review") advisorNotice = yield* saveAdvisorReviewNotice(inputTurn);
                rejectedGoal = Boolean(
                  yield* GoalStore.use((goals) => goals.turnFailed(turn.id, `${code}: ${problem}`)),
                );
                rejected = true;

                return;
              }

              if (yield* queueFreshSession(current, turn, permissionMode)) return;
              const resumed = current.policy_paused_turn_id ? yield* resumePolicyQueue(inputTurn) : undefined;
              consumedReports = resumed?.ids ?? [];
              const admitted = resumed?.turn ?? inputTurn;
              const priorContext = current.provider_binding_id ? yield* turnStartContext(turn, models, model) : "";

              const command = startTurnCommand(
                spec,
                admitted,
                hostContext[coreState].options.userId,
                priorContext,
                settings,
              );

              yield* applyBranchNote(threadId, admitted, command, current.settings.branchNote);

              if (
                model !== (turn.model ?? "") ||
                effort !== (turn.effort ?? "") ||
                serviceTier !== (turn.service_tier ?? "") ||
                permissionMode !== (turn.permission_mode ?? "") ||
                threadPermissionMode !== (turn.thread_permission_mode ?? "")
              ) {
                yield* s.setTurnSettings(turn.id, { model, effort, serviceTier, permissionMode, threadPermissionMode });
              }

              const enqueue = s.enqueueCommand({
                workerId,
                command,
                threadId,
                turnId: turn.id,
                ttlSeconds: TTL.startTurn,
              });

              const start = yield* turn.provider_switch ? withProviderSwitchStart(turn.id, enqueue) : enqueue;

              return {
                command: start,
                change: yield* recordTurnModelChange(threadId, turn.id, { model, effort }, models),
              };
            }),
          ),
        ),
      ),
    );
  } catch (error) {
    // Another pass (a finished turn and a new message at once, or another instance) started it first.
    if (violates(error, "worker_commands_one_start")) return true;
    throw error;
  }

  if (!stored) {
    if (advisorNotice) publishStoredEvent(hostContext, threadId, advisorNotice);

    if (rejected) await coreBroadcastTurn(hostContext, threadId, turn.id, "finished");

    if (rejectedGoal) await coreBroadcastGoal(hostContext, threadId);

    return quotaWaiting;
  }

  for (const id of consumedReports) await coreBroadcastTurn(hostContext, threadId, id);

  if (stored.change) publishStoredEvent(hostContext, threadId, stored.change);
  await coreBroadcastTurn(hostContext, threadId, turn.id);
  await coreBroadcastThread(hostContext, threadId);
  const commandToDeliver = stored.command;

  const deliver = () => {
    void coreDeliver(hostContext, workerId, commandToDeliver);
  };

  // Admission waits for the durable outbox and UI update, not a worker acknowledgement.
  if (!hostContext[coreState].actions.defer(deliver)) deliver();

  return true;
}

function checkStartAdmission(core: GatewayCore, thread: ThreadRow, turn: TurnRow) {
  return Effect.gen(function* () {
    if (
      (turn.resume_reason === "worker_oom" || turn.resume_reason === "worker_update") &&
      turn.resumes_turn_id &&
      (yield* cancelStaleWorkerRecovery(thread.id, turn.resumes_turn_id, turn.id, turn.resume_reason))
    )
      return "cancelled";

    return yield* checkQuotaAdmission(thread, turn, core.usage.now(), core.online.has(thread.worker_id ?? ""));
  });
}

export interface CoreWorkLoopMethods {
  sweep(): Promise<string[]>;
  startSweep(intervalMs?: number): void;
  stopSweep(): Promise<void>;
  pump(threadId: string): Promise<void>;
}

export const coreWorkLoopMethods: CoreWorkLoopMethods = {
  /**
   * Finds and fixes what no turn end settled (docs/durability.md, "Stany tury i wątku"): open items of finished
   * turns, threads running without a running turn, interrupted or failed threads that can take turns, interactions
   * of finished turns. Idempotent; at gateway start and every few minutes. Returns the threads it changed.
   */
  async sweep(this: GatewayCore): Promise<string[]> {
    await pumpResumedThreads(this);
    await this.bus.deliverAnswers();
    await this.bus.deliverNotifications();

    const threads = await this[coreState].actions.run(Ingest.use((i) => i.unsettledThreads(SWEEP_STALE_SECONDS)));

    const changed: string[] = [];

    for (const threadId of threads) {
      try {
        if (await coreSettle(this, threadId, SETTLE_SWEEP, { staleSeconds: SWEEP_STALE_SECONDS }))
          changed.push(threadId);
      } catch (error) {
        coreLog(this, `sweep of thread ${threadId} failed: ${describeError(error)}`);
      }
    }

    return changed;
  },

  /** Sweeps now and then periodically (main.ts); tests call sweep() directly. */
  startSweep(this: GatewayCore, intervalMs = SWEEP_INTERVAL_MS): void {
    this.watchdogs.start();

    const run = () =>
      void detachDatabaseScope(() =>
        this.sweep().catch((cause: unknown) => coreLog(this, `sweep failed: ${describeError(cause)}`)),
      );

    run();
    this[coreState].sweepTimer ??= setInterval(run, intervalMs);
    void this.cli.start();
    this.environment.sources.start();
    this.worktrees.cleanup.start();
    this.imports.runner.start();
    this.copyJobs.start();
    this.workerPools.start();
    this.threadTransfers.resume();
    this.github.start();
    this.proxyAccounts.start();
    this.usage.start();
    this.snoozes.start();
    this.inactivityArchive.start();
  },

  async stopSweep(this: GatewayCore): Promise<void> {
    await this.workerPools.stop();
    this.cli.stop();
    this.proxyAccounts.stop();
    await this.usage.stop();
    this.connectors.stop();
    this.secrets.stop();

    if (this[coreState].sweepTimer) clearInterval(this[coreState].sweepTimer);
    this[coreState].sweepTimer = undefined;
    await closeGatewaySteps({
      "environment sources": () => this.environment.sources.stop(),
      "environment marketplaces": () => this.environment.marketplaces.stop(),
      "worktree cleanup": () => this.worktrees.cleanup.stop(),
      imports: () => this.imports.runner.stop(),
      "workspace copies": () => this.copyJobs.stop(),
      "thread transfers": () => this.threadTransfers.stop(),
      "thread snoozes": () => this.snoozes.stop(),
      "inactive thread archive": () => this.inactivityArchive.stop(),
      // A repair pass delivers notes: repairs stop first, then the note timers, their ticks and deliveries in flight.
      "thread repairs and notes": async () => {
        await threadRepairs(this).stop();

        // One failing stop must not skip the other's drain; the first failure still reaches the close log.
        const stopped = await Promise.allSettled([
          this.backgroundTasks.stop(),
          this.github.checkWatches.stop(),
          this.watchdogs.stop(),
        ]);

        const failed = stopped.find((r) => r.status === "rejected");

        if (failed) throw failed.reason;
      },
      GitHub: () => this.github.stopDetectionAndAccounts(),
      "thread watch revisions": () =>
        stopThreadWatchRevisions(this[coreState].options.runtime, this[coreState].options.userId),
    });
  },

  /** Starts the next queued turn of a thread when it is ready and nothing else runs. */
  async pump(this: GatewayCore, threadId: string): Promise<void> {
    this[coreState].pumpAdmissions++;

    try {
      if (!this[coreState].actions.defer(() => this.pump(threadId))) await corePumpQueued(this, threadId);
    } finally {
      this[coreState].pumpAdmissions--;
    }
  },
};
