import { codexGoalCommand, GOAL_COMMAND_TTL_SECONDS } from "../store/initial-codex-goal.ts";
import { checkThreadCheckout, lockOwnerThread } from "../store/thread-lock.ts";
import {
  recordGoalControlFailure,
  clearGoalControl,
  lockGoalBinding,
  nativeGoalCap,
} from "../store/provider-goal-admission.ts";
import { GOAL_BUDGET_USED, goalProviderLimit } from "../store/goal-provider-switch.ts";
import { queuedProviderSwitch } from "../store/provider-switch-intent.ts";
import { TRANSFER_BUSY } from "../store/errors.ts";
import { providerOf, supportsNativeGoals } from "@canopy/domain/harnesses";
import { requireThreadModule } from "./thread-module-runtime.ts";
import { create } from "@bufbuild/protobuf";
import { GoalDirective, ItemStatus, ui, type CommandResult, type SetGoal } from "@canopy/contracts";
import { threadSandbox } from "../store/thread-sandbox.ts";
import { SANDBOX_GOAL_UNAVAILABLE } from "./thread-sandbox.ts";
import { Effect } from "effect";
import { claudeGoalCommand, isFinished } from "@canopy/domain";
import { GoalStore, toUiGoal, toUiTurn, type GoalRow, type ThreadRow } from "../store/index.ts";
import { titleContext } from "./thread-titles.ts";
import { coreDispatch } from "./core-commands.ts";
import { coreState, InvalidError, MAX_OBJECTIVE, TTL } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { coreAutoTitle } from "./core-titles.ts";
import { coreBroadcastThread, coreLog, coreRun } from "./core-broadcast.ts";

export async function coreGoalToHarness(
  hostContext: GatewayCore,
  thread: ThreadRow,
  goal: GoalRow,
  directive: GoalDirective,
  objective = "",
  tokenBudget = 0n,
  resetForProviderSwitch = false,
  controlId?: string,
): Promise<void> {
  if (thread.settings.browserOnly) throw new InvalidError("Browser-only sessions cannot run goals.");

  if (threadSandbox(thread)) throw new InvalidError(SANDBOX_GOAL_UNAVAILABLE);

  if (!supportsNativeGoals(providerOf(thread.provider)))
    throw new InvalidError("This provider does not support native goals.");

  if (thread.provider === "claude") {
    // The evaluator keeps a goal turn running: stopping the goal stops the turn.
    if (directive !== GoalDirective.RUN) await hostContext.interrupt(thread.id);
    const text = claudeGoalCommand(directive === GoalDirective.RUN ? goal.objective : undefined);

    const turn = await coreGoals(hostContext, (s) =>
      s.enqueueGoalTurn({ threadId: thread.id, goalId: goal.id, text, ...(controlId && { turnId: controlId }) }),
    );

    hostContext.hub.publishThread(
      thread.id,
      create(ui.ThreadUpdateSchema, { change: { case: "turn", value: toUiTurn(turn) } }),
    );
    await hostContext.pump(thread.id);

    return;
  }

  // Before threadReady the goal row is the durable intent. No native session can accept a command yet.
  if (!thread.provider_thread_id) {
    if (thread.status !== "creating" && directive === GoalDirective.RUN)
      throw new InvalidError("Codex couldn’t start this thread. Start a new thread to run the goal.");

    return;
  }

  const spec = await coreRun(hostContext, (s) => Effect.succeed(s.threadSpec(thread)));
  await coreDispatch(
    hostContext,
    thread.worker_id ?? "",
    {
      ...(controlId && { commandId: controlId }),
      kind: codexGoalCommand(spec, goal.id, directive, objective, tokenBudget, resetForProviderSwitch),
    },
    { threadId: thread.id, ttlSeconds: GOAL_COMMAND_TTL_SECONDS },
  );
}

/** Resume a native goal in place to preserve its budget and usage; re-send a goal the worker never confirmed. */
export async function resumeHarnessGoal(core: GatewayCore, thread: ThreadRow, goal: GoalRow) {
  if (goal.provider_resume_switch_id) return core.pump(thread.id);

  if (goal.native_status && goal.native_status !== "cleared") {
    const [bucket] =
      thread.provider_binding_id && goal.token_budget !== null
        ? await core[coreState].actions.run(nativeGoalCap(goal.id, thread.provider_binding_id))
        : [];

    return coreGoalToHarness(core, thread, goal, GoalDirective.RUN, "", BigInt(bucket?.cap ?? 0));
  }

  return coreGoalToHarness(core, thread, goal, GoalDirective.RUN, goal.objective, BigInt(goal.token_budget ?? 0));
}

/** StopTask to the thread's worker for a background item (the user's Stop, an agent's stop_background_task). */
export async function coreStopTask(hostContext: GatewayCore, threadId: string, itemId: string): Promise<void> {
  const thread = await coreRun(hostContext, (s) => s.thread(threadId));
  const item = await coreRun(hostContext, (s) => s.threadItem(threadId, itemId));

  if (item?.content.case !== "backgroundTask") throw new InvalidError("background task not found");

  if (!thread.worker_id) throw new InvalidError("the thread has no worker");
  await coreDispatch(
    hostContext,
    thread.worker_id,
    { kind: { case: "stopTask", value: { threadId, taskId: item.content.value.taskId } } },
    { threadId, ttlSeconds: TTL.stopTask },
  );
}

/** SetGoal answered: a failure is shown on the goal (and its status goes back), a success clears it. */
export async function coreGoalAnswered(core: GatewayCore, command: SetGoal, result: CommandResult): Promise<void> {
  const { threadId, goalId } = command;

  if (!threadId) return;

  if (!goalId) {
    await core.pump(threadId);

    return;
  }

  const { actions } = core[coreState];
  await actions.transaction(async () => {
    let broadcastGoal = false;
    let broadcastThread = false;
    let pumped = false;

    const settle = async () => {
      const binding = command.thread?.providerBindingId ?? "";

      const [current] = await actions.run(lockGoalBinding(threadId, binding));

      if (!current) return;

      if (command.resetForProviderSwitch || command.directive === GoalDirective.ADJUST_BUDGET) {
        const [receipt] = await actions.run(clearGoalControl(goalId, binding, result.commandId));

        if (!receipt) return;
      }

      if (result.ok) {
        broadcastGoal = Boolean(await coreGoals(core, (s) => s.commandSucceeded(goalId)));

        return;
      }

      const error = result.errorMessage ? `${result.errorCode}: ${result.errorMessage}` : result.errorCode;
      coreLog(core, `goal command for thread ${threadId} failed: ${error}`);

      if (command.resetForProviderSwitch || command.directive === GoalDirective.ADJUST_BUDGET) {
        const [paused] = await actions.run(
          recordGoalControlFailure(goalId, binding, command.resetForProviderSwitch, error),
        );

        if (paused) {
          const thread = await coreRun(core, (s) => s.thread(threadId));
          await coreGoalToHarness(core, thread, paused, GoalDirective.PAUSE);
          pumped = thread.provider === "claude";
        }
      } else await coreGoals(core, (s) => s.commandFailed(goalId, error));

      broadcastGoal = true;
      broadcastThread = true;
    };

    await settle();

    // Any settled SetGoal unblocks prepareProviderSwitch; pump once after commit and broadcasts.
    if (broadcastGoal || broadcastThread || !pumped) {
      actions.defer(async () => {
        if (broadcastGoal) await coreBroadcastGoal(core, threadId);

        if (broadcastThread) await coreBroadcastThread(core, threadId);

        if (!pumped) await core.pump(threadId);
      });
    }
  });
}

export async function coreBroadcastGoal(hostContext: GatewayCore, threadId: string): Promise<void> {
  const goal = await coreGoals(hostContext, (s) => s.latest(threadId));

  if (goal)
    hostContext.hub.publishThread(
      threadId,
      create(ui.ThreadUpdateSchema, { change: { case: "goal", value: toUiGoal(goal) } }),
    );
}

export function coreGoals<A, E>(
  hostContext: GatewayCore,
  use: (store: GoalStore["Service"]) => Effect.Effect<A, E>,
): Promise<A> {
  return hostContext[coreState].actions.run(GoalStore.use(use));
}

export interface CoreGoalsMethods {
  setGoal(request: ui.SetGoalRequest): Promise<ui.Goal>;
  stopBackgroundTask(request: ui.StopBackgroundTaskRequest): Promise<void>;
}

/**
 * The user's goal actions (docs/goals.md). The goal row records the decision at once; the harness confirms
 * through goal_state events.
 * - Codex: SetGoal to the worker (thread/goal/set|clear). Codex continues the thread by itself.
 * - Claude: `/goal …` as a queued turn of the goal. Claude has no pause: pause and clear interrupt the
 *   running turn (the evaluator keeps a goal turn going) and queue `/goal clear`; resume sets it again.
 */
async function setThreadGoal(this: GatewayCore, request: ui.SetGoalRequest): Promise<string> {
  await this[coreState].actions.run(lockOwnerThread(request.threadId, this[coreState].options.userId));
  const thread = await coreRun(this, (s) => s.thread(request.threadId));

  if (thread.owner_user_id !== this[coreState].options.userId) throw new InvalidError("thread not found");

  if (thread.archived_at) throw new InvalidError("the thread is archived");

  if (thread.preparation_fingerprint) throw new InvalidError("This thread's worktree is not ready.");

  if (thread.rewind_pending_id) throw new InvalidError("This thread is rewinding. Wait for it to finish.");

  if (thread.transfer_pending_id) throw new InvalidError(TRANSFER_BUSY);

  if (thread.runtime !== "worker" || !thread.worker_id) throw new InvalidError("goals need a worker thread");

  if (thread.settings.browserOnly) throw new InvalidError("Browser-only sessions cannot run goals.");

  if (threadSandbox(thread)) throw new InvalidError(SANDBOX_GOAL_UNAVAILABLE);

  if (request.action === "set" && thread.cwd)
    await this[coreState].actions.run(checkThreadCheckout(thread.worker_id, thread.cwd));

  if (
    (request.action === "set" || request.action === "resume") &&
    (await this[coreState].actions.run(queuedProviderSwitch(thread.id)))
  )
    throw new InvalidError("Wait for the provider change before starting a goal.");
  const claude = thread.provider === "claude";
  const current = await coreGoals(this, (s) => s.latest(thread.id));
  const open = current && !isFinished(current.status) ? current : undefined;
  let goal: GoalRow;

  switch (request.action) {
    case "set": {
      const objective = request.objective.trim();

      if (!objective) throw new InvalidError("objective is required");

      if (objective.length > MAX_OBJECTIVE)
        throw new InvalidError(`objective is limited to ${MAX_OBJECTIVE} characters`);

      if (!supportsNativeGoals(providerOf(thread.provider)))
        throw new InvalidError("This provider does not support native goals.");

      if (claude && request.tokenBudget > 0n) throw new InvalidError("Claude goals have no token budget");

      if (claude && open?.status === "active" && !open.provider_resume_switch_id) await this.interrupt(thread.id);
      goal = await coreGoals(this, (s) =>
        s.create({
          threadId: thread.id,
          objective,
          tokenBudget: request.tokenBudget,
          userId: this[coreState].options.userId,
        }),
      );

      if (goal.provider_resume_switch_id) await this.pump(thread.id);
      else await coreGoalToHarness(this, thread, goal, GoalDirective.RUN, objective, request.tokenBudget);
      break;
    }

    case "pause":
      if (open?.status !== "active") throw new InvalidError("no active goal to pause");
      goal = await coreGoals(this, (s) => s.setStatus(open.id, "paused"));

      if (!open.provider_resume_switch_id) await coreGoalToHarness(this, thread, goal, GoalDirective.PAUSE);
      break;
    case "resume": {
      if (!open || open.status === "active") throw new InvalidError("no paused goal to resume");
      const limit = goalProviderLimit(thread.provider, open.token_budget);

      if (limit) throw new InvalidError(limit);

      if (open.token_budget !== null && BigInt(open.token_budget) <= BigInt(open.tokens_used))
        throw new InvalidError(GOAL_BUDGET_USED);
      goal = await coreGoals(this, (s) => s.setStatus(open.id, "active"));

      await resumeHarnessGoal(this, thread, goal);
      break;
    }

    case "clear":
      if (!open) throw new InvalidError("no open goal to clear");
      goal = await coreGoals(this, (s) => s.setStatus(open.id, "cancelled"));

      if (!open.provider_resume_switch_id) await coreGoalToHarness(this, thread, goal, GoalDirective.CLEAR);
      break;
    default:
      throw new InvalidError("action is set, pause, resume or clear");
  }

  return goal.id;
}

export const coreGoalsMethods: CoreGoalsMethods = {
  async setGoal(this: GatewayCore, request: ui.SetGoalRequest) {
    const { actions } = this[coreState];

    const goalId = await actions.transaction(async () => {
      await requireThreadModule(this);
      const id = await setThreadGoal.call(this, request);

      // Claude goal turns are admitted after commit. Publish the resulting state even for nested bot actions.
      actions.defer(async () => {
        await coreBroadcastGoal(this, request.threadId);
        await coreBroadcastThread(this, request.threadId);
      });

      if (request.action === "set") coreAutoTitle(this, request.threadId, titleContext({ text: request.objective }));

      return id;
    });

    return toUiGoal(await coreGoals(this, (store) => store.goal(goalId)));
  },

  /** Stops a running background task (StopTask to the worker; the item ends when the worker reports it). */
  async stopBackgroundTask(this: GatewayCore, request: ui.StopBackgroundTaskRequest): Promise<void> {
    const thread = await coreRun(this, (s) => s.thread(request.threadId));

    if (thread.owner_user_id !== this[coreState].options.userId) throw new InvalidError("thread not found");
    const item = await coreRun(this, (s) => s.threadItem(thread.id, request.itemId));

    if (item?.content.case !== "backgroundTask") throw new InvalidError("background task not found");

    if (item.status !== ItemStatus.IN_PROGRESS) throw new InvalidError("the background task is not running");
    await coreStopTask(this, thread.id, request.itemId);
  },
};
