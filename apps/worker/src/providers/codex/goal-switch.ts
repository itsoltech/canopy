import { Effect } from "effect";
import type { ThreadSpec } from "@canopy/contracts";
import { threadEvents } from "./thread-events.ts";
import { fail, type CodexThreadContext, type Entry } from "./thread-types.ts";

/** Clear a previous visit's counters before arming a new evaluator. Reconcile an ambiguous native set from its snapshot. */
export function restoreCodexGoal(
  ctx: CodexThreadContext,
  entry: Entry,
  spec: ThreadSpec,
  restore: { goalId: string; commandId: string },
  objective: string,
  budget: bigint,
) {
  return Effect.gen(function* () {
    const { goalId, commandId } = restore;
    const reason = fail(spec.threadId, "restore goal");

    if (!goalId || !spec.providerBindingId || !objective || entry.codexId !== spec.providerThreadId)
      return yield* reason({ message: "The prepared Codex goal session changed." });

    const prepared = yield* ctx.journal
      .goalResetCommand(spec.threadId, spec.providerBindingId, goalId, commandId)
      .pipe(Effect.mapError(reason));

    const remember = () =>
      ctx.journal
        .prepareGoalReset(spec.threadId, spec.providerBindingId, goalId, commandId)
        .pipe(Effect.mapError(reason));

    // Older journals marked the installation without a command ID. Its first replay may only reconcile.
    if (prepared?.seen === null) yield* remember();

    const { goal } = yield* ctx.codex
      .request("thread/goal/get", { threadId: entry.codexId })
      .pipe(Effect.mapError(reason));

    if (prepared && goal) {
      if (prepared.seen === 0) yield* remember();

      if (goal.objective !== objective)
        return yield* reason({ message: "The native goal changed after it was installed." });

      let snapshot = goal;

      if (goal.status === "paused" && prepared.seen === 0 && (budget === 0n || budget > BigInt(goal.tokensUsed))) {
        const resumed = yield* ctx.codex
          .request("thread/goal/set", {
            threadId: entry.codexId,
            origin: "user",
            status: "active",
            tokenBudget: budget > 0n ? Number(budget) : null,
          })
          .pipe(Effect.mapError(reason));

        snapshot = resumed.goal;
      }

      yield* threadEvents(ctx).record(entry, {
        method: "thread/goal/updated",
        params: { threadId: entry.codexId, turnId: null, goal: snapshot },
      });

      if (
        budget > 0n &&
        snapshot.status === "active" &&
        (snapshot.tokenBudget === null || BigInt(snapshot.tokenBudget) > budget)
      )
        yield* adjustCodexGoalBudget(ctx, entry.codexId, objective, budget).pipe(Effect.mapError(reason));

      return;
    }

    if (prepared && prepared.seen !== 0)
      return yield* reason({
        message: "Codex did not retain the last goal installation. Check the saved work, then resume the goal.",
      });

    if (goal) {
      entry.mapper.resettingGoal = true;
      yield* ctx.codex
        .request("thread/goal/clear", { threadId: entry.codexId, origin: "user" })
        .pipe(Effect.mapError(reason));
    }

    // If the worker dies before recording the clear, the next get sees null. After this write, a matching native
    // goal proves that set ran, including one that finished before its command ACK reached the gateway.
    yield* remember();

    yield* ctx.codex
      .request("thread/goal/set", {
        threadId: entry.codexId,
        origin: "user",
        objective,
        status: "active",
        tokenBudget: budget > 0n ? Number(budget) : null,
      })
      .pipe(Effect.mapError(reason));
  });
}

/** Do not wake the evaluator or restore a looser cap if two corrections arrive in reverse order. */
export function adjustCodexGoalBudget(ctx: CodexThreadContext, nativeId: string, objective: string, budget: bigint) {
  return Effect.gen(function* () {
    const { goal } = yield* ctx.codex.request("thread/goal/get", { threadId: nativeId });

    if (!goal || goal.objective !== objective || goal.status === "complete") return;
    const cap = Number(budget);

    if (goal.tokenBudget !== null && goal.tokenBudget <= cap) return;
    const exhausted = cap <= goal.tokensUsed;
    yield* ctx.codex.request("thread/goal/set", {
      threadId: nativeId,
      origin: "user",
      ...(cap > 0 && { tokenBudget: cap }),
      ...(exhausted && goal.status === "active" && { status: "paused" }),
    });
  });
}
