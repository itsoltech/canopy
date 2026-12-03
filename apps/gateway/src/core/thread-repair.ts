import type { StoredEvent } from "../store/ingest.ts";
import { coreNameBranchAfterTurn } from "../worktrees/branch-naming.ts";
import { coreBroadcastThread, coreBroadcastTurn, coreRun } from "./core-broadcast.ts";
import { SETTLE_SWEEP, SETTLE_TURN_ENDED, SWEEP_STALE_SECONDS, steerOf } from "./core-context.ts";
import { coreBroadcastGoal } from "./core-goals.ts";
import { corePublishInteraction } from "./core-interactions.ts";
import { corePublishSteer, coreSteers } from "./core-messages.ts";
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
}

export function emptyRepairPlan(): ThreadRepairPlan {
  return {
    turns: new Set(),
    finished: new Set(),
    permissions: new Set(),
    steers: new Set(),
    shellInputs: new Set(),
    started: false,
  };
}

export function mergeRepairPlan(into: ThreadRepairPlan, from: ThreadRepairPlan): void {
  for (const key of ["turns", "finished", "permissions", "steers", "shellInputs"] as const)
    for (const id of from[key]) into[key].add(id);
  into.started ||= from.started;
}

export function repairPlanOf(stored: readonly StoredEvent[]): ThreadRepairPlan {
  const plan = emptyRepairPlan();

  for (const { event, advisorFollowupTurnId } of stored) {
    const body = event.body;

    if (event.turnId) plan.turns.add(event.turnId);

    if (advisorFollowupTurnId) plan.turns.add(advisorFollowupTurnId);

    if (body.case === "turnFinished") plan.finished.add(event.turnId);

    if (body.case === "turnStarted") plan.started = true;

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
  await step(() => core.backgroundTasks.deliver(threadId));

  if (plan.started) await step(() => core.checkWatches.deliver(threadId));

  if (ended) coreNameBranchAfterTurn(core, threadId);

  if (failures.length) throw failures[0];
}
