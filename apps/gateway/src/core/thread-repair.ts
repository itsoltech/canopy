import { AgentBusStore } from "../store/index.ts";
import type { StoredEvent } from "../store/ingest.ts";
import { coreBroadcastThread, coreBroadcastTurn, coreRun } from "./core-broadcast.ts";
import { coreState, SETTLE_SWEEP, SETTLE_TURN_ENDED, SWEEP_STALE_SECONDS, steerOf } from "./core-context.ts";
import { coreBroadcastGoal } from "./core-goals.ts";
import { corePublishInteraction } from "./core-interactions.ts";
import { corePublishSteer, coreSendSteer, coreSteers } from "./core-messages.ts";
import { coreSettle } from "./core-work-loop.ts";
import type { GatewayCore } from "./core.ts";
import { settleTurnPermissions } from "./live-turn-permissions.ts";

/** What a committed batch asked of its thread; a repair rebuilds those effects from the database. */
export interface ThreadRepairPlan {
  /** Turns whose state the UI follows (started, finished, advisor follow-ups, goals, permissions). */
  readonly turns: Set<string>;
  readonly finished: Set<string>;
  readonly permissions: Set<string>;
  readonly steers: Set<string>;
  readonly shellInputs: Set<string>;
  started: boolean;
  /** GitHub PR detection was requested (thread ready, turn boundaries, completed items). */
  detect: boolean;
}

export function emptyRepairPlan(): ThreadRepairPlan {
  return {
    turns: new Set(),
    finished: new Set(),
    permissions: new Set(),
    steers: new Set(),
    shellInputs: new Set(),
    started: false,
    detect: false,
  };
}

export function mergeRepairPlan(into: ThreadRepairPlan, from: ThreadRepairPlan): void {
  for (const key of ["turns", "finished", "permissions", "steers", "shellInputs"] as const)
    for (const id of from[key]) into[key].add(id);
  into.started ||= from.started;
  into.detect ||= from.detect;
}

export function repairPlanOf(stored: readonly StoredEvent[]): ThreadRepairPlan {
  const plan = emptyRepairPlan();

  for (const { event, projectTurnId, advisorFollowupTurnId, quotaTurnIds } of stored) {
    const body = event.body;

    if (event.turnId) plan.turns.add(event.turnId);

    if (projectTurnId) plan.turns.add(projectTurnId);

    if (advisorFollowupTurnId) plan.turns.add(advisorFollowupTurnId);

    for (const turnId of quotaTurnIds ?? []) plan.turns.add(turnId);

    if (body.case === "turnFinished") plan.finished.add(event.turnId);

    if (body.case === "turnStarted") plan.started = true;

    if (
      body.case === "threadReady" ||
      body.case === "turnStarted" ||
      body.case === "turnFinished" ||
      body.case === "itemCompleted"
    )
      plan.detect = true;

    if (body.case === "turnPermissionsChanged") plan.permissions.add(event.turnId);

    if (body.case === "shellInputPrepared") plan.shellInputs.add(body.value.inputId);
    const steerId = steerOf(event);

    if (steerId) plan.steers.add(steerId);
  }

  return plan;
}

/** The turns and steers that carry a prepared shell input show its new state. */
export async function publishShellInput(core: GatewayCore, threadId: string, inputId: string): Promise<void> {
  for (const turn of await coreRun(core, (s) => s.turnsOf(threadId)))
    if (turn.input.shellInputId === inputId) await coreBroadcastTurn(core, threadId, turn.id);

  for (const steer of await coreSteers(core, (s) => s.ofThread(threadId)))
    if (steer.input.shellInputId === inputId) await corePublishSteer(core, steer.id);
}

/**
 * Targeted sweep of one thread after its post-commit effects failed: every step is idempotent and reads the
 * committed state, so a repeated pass cannot start, notify or forward anything twice. Each step runs even when an
 * earlier one fails; the first failure is rethrown so the caller retries the pass.
 */
export async function repairThread(core: GatewayCore, threadId: string, plan: ThreadRepairPlan): Promise<void> {
  const failures: unknown[] = [];

  const step = async <A>(run: () => Promise<A>) => {
    try {
      await run();
    } catch (error) {
      failures.push(error);
    }
  };

  const ended = plan.finished.size > 0;

  await step(() =>
    ended
      ? coreSettle(core, threadId, SETTLE_TURN_ENDED, { publishThread: false })
      : coreSettle(core, threadId, SETTLE_SWEEP, { publishThread: false, staleSeconds: SWEEP_STALE_SECONDS }),
  );
  await step(async () => {
    for (const interaction of await coreRun(core, (s) => s.pendingInteractions(threadId))) {
      await corePublishInteraction(core, interaction);
      await core.bus.onInteraction(interaction);
    }
  });

  for (const turnId of plan.permissions) await step(() => settleTurnPermissions(core, threadId, turnId));

  for (const inputId of plan.shellInputs) await step(() => publishShellInput(core, threadId, inputId));

  for (const turnId of plan.turns) await step(() => coreBroadcastTurn(core, threadId, turnId));

  for (const steerId of plan.steers) await step(() => corePublishSteer(core, steerId));
  await step(() => coreBroadcastGoal(core, threadId));
  await step(() => coreBroadcastThread(core, threadId));
  await step(() => core.pump(threadId));

  for (const turnId of plan.finished) await step(() => core.bus.onTurnFinished(turnId));
  // A report or forwarded question may be committed while its recipient's wake-up failed; it is pending no more.
  await step(() => wakeRecipients(core, threadId, plan));
  await step(() => resendNoteSteers(core, threadId));
  await step(() => core.backgroundTasks.attempt(threadId));
  await step(() => core.watchdogs.attempt(threadId));

  if (plan.started) await step(() => core.github.checkWatches.attempt(threadId));

  if (plan.detect) await step(() => core.github.detection.record(threadId));

  if (ended) core.worktrees.nameBranchFromConversation(threadId);

  if (failures.length) throw failures[0];
}

/** Recipients the thread's committed reports and questions woke: their turn starts, their steer is sent. */
async function wakeRecipients(core: GatewayCore, threadId: string, plan: ThreadRepairPlan): Promise<void> {
  const { actions, options } = core[coreState];

  const woken = await actions.run(
    AgentBusStore.use((s) => s.wokenThreads(options.userId, threadId, [...plan.finished])),
  );

  for (const thread of new Set(woken.map((w) => w.thread_id))) {
    for (const { turn_id, steer_id } of woken.filter((w) => w.thread_id === thread)) {
      if (turn_id) await coreBroadcastTurn(core, thread, turn_id);

      if (steer_id) await coreSendSteer(core, steer_id);
    }

    await core.pump(thread);
  }
}

/**
 * A note steer committed with its notes ("steering") whose send to the worker failed: deliveries pick only waiting
 * notes, so the steer is sent again under its own id (idempotent, as the background tick does).
 */
async function resendNoteSteers(core: GatewayCore, threadId: string): Promise<void> {
  for (const steer of await coreSteers(core, (s) => s.ofThread(threadId)))
    if (
      steer.status === "pending" &&
      (steer.background_note || steer.input.prChecks?.length || steer.notification_call_id)
    )
      await coreSendSteer(core, steer.id);
}
